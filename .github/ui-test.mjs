// Prueba en navegadores reales: WebKit (el motor de Safari / iPhone) y Chromium (Android).
// Uso: node ui-test.mjs http://localhost:8080   (las capturas quedan en ./capturas)
import { chromium, webkit, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

const B = process.argv[2] || 'http://localhost:8080';
const CLAVE = 'Prueba123';
const iphone = devices['iPhone 15 Pro'] ?? devices['iPhone 13'];
const android = devices['Pixel 7'] ?? devices['Pixel 5'];
mkdirSync('capturas', { recursive: true });

let fallos = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) fallos++; };
const nombreArchivo = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

async function abrir(browser, opciones = {}) {
    const ctx = await browser.newContext(opciones);
    const page = await ctx.newPage();
    page.errores = [];
    page.externos = new Set();
    // Se ignora el registro del service worker cortado por navegar muy rápido (solo pasa en la prueba automática)
    const anotar = t => { if (!/sw\.js/.test(t)) page.errores.push(t); };
    page.on('pageerror', e => anotar('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') anotar('console: ' + m.text()); });
    page.on('request', r => {
        const u = new URL(r.url());
        if (u.protocol.startsWith('http') && !['localhost', '127.0.0.1'].includes(u.hostname)) page.externos.add(u.hostname);
    });
    return { ctx, page };
}

// Cada parte corre por separado: si una falla, las demás siguen y queda una captura de pantalla
async function parte(nombre, browser, perfil, fn) {
    console.log(`\n— ${nombre}`);
    const { ctx, page } = await abrir(browser, perfil);
    try { await fn(page); }
    catch (e) {
        ok(false, `${nombre}: se detuvo → ${String(e.message).split('\n')[0]}`);
        await page.screenshot({ path: `capturas/error-${nombreArchivo(nombre)}.png`, fullPage: true }).catch(() => { });
    } finally { await ctx.close(); }
}

async function entrar(page, usuario) {
    await page.goto(B + '/Cuenta/Login');
    await page.fill('#Usuario', usuario);
    await page.fill('#Contrasena', CLAVE);
    await Promise.all([
        page.waitForURL(u => !new URL(u).pathname.startsWith('/Cuenta/Login'), { timeout: 15000 }),
        page.click('button[type=submit]')
    ]);
}

async function crearUsuario(page, nombre, usuario, rol, integrante) {
    await page.goto(B + '/Usuarios/Crear');
    await page.fill('#NombreCompleto', nombre);
    await page.selectOption('#selRol', rol);
    if (await page.locator('#IntegranteId').isVisible())
        await page.selectOption('#IntegranteId', { label: integrante }).catch(() => page.selectOption('#IntegranteId', { index: 1 }));
    await page.fill('#Usuario', usuario);
    await page.fill('#Contrasena', CLAVE);
    await page.fill('#ConfirmarContrasena', CLAVE);
    await Promise.all([
        page.waitForURL(u => !new URL(u).pathname.endsWith('/Crear'), { timeout: 15000 }),
        page.getByRole('button', { name: /Crear usuario/ }).click()
    ]);
    ok(true, `usuario "${usuario}" (${rol}) creado`);
}

// Abre la agenda, toca el día de la contratación de prueba y luego el ojito
let FECHA_PRUEBA = null, ID_PRUEBA = null;
async function revisarAgenda(page, usuario, esAdmin, etiqueta, esIntegrante = false) {
    await entrar(page, usuario);
    await page.goto(B + '/Agenda');
    await page.waitForSelector('.fc-daygrid-day', { timeout: 15000 });
    const eventos = await page.evaluate(async () =>
        (await fetch('/Agenda/Eventos?start=2025-01-01T00:00:00&end=2031-01-01T00:00:00&canceladas=false')).json());
    let fecha = null;
    if (esIntegrante) {
        // El integrante no ve nombres: en la agenda todos dicen "Cliente"
        ok(eventos.length > 0 && eventos.every(x => x.title === 'Cliente' && x.extendedProps.cliente === 'Cliente'),
            `${etiqueta}: en el calendario los eventos dicen "Cliente" (${[...new Set(eventos.map(x => x.title))].join(', ')})`);
        fecha = FECHA_PRUEBA;
    } else {
        const ev = eventos.find(x => (x.title || '').includes('Cliente Prueba'));
        if (ev) { fecha = ev.start.substring(0, 10); FECHA_PRUEBA = fecha; ID_PRUEBA = ev.id; }
    }
    ok(!!fecha, `${etiqueta}: la contratación de prueba aparece en la agenda (${fecha})`);
    if (!fecha) return;

    for (let i = 0; i < 40 && (await page.locator(`td.fc-daygrid-day[data-date="${fecha}"]`).count()) === 0; i++)
        await page.click('.fc-next-button');
    const celda = page.locator(`td.fc-daygrid-day[data-date="${fecha}"]`).first();
    await celda.click();
    try { await page.waitForSelector('#modalDia .dia-tarjeta', { timeout: 6000 }); }
    catch { await celda.tap(); await page.waitForSelector('#modalDia .dia-tarjeta', { timeout: 10000 }); }

    const tarjeta = esIntegrante ? page.locator('#modalDia .dia-tarjeta').first() : page.locator('#modalDia .dia-tarjeta', { hasText: 'Cliente Prueba' }).first();
    await tarjeta.locator('[data-ver]').click();
    const ficha = tarjeta.locator('.dia-ficha');
    await ficha.waitFor({ state: 'visible', timeout: 5000 });
    await ficha.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `capturas/agenda-${nombreArchivo(etiqueta)}.png` });
    // La hoja del día (ya abierta y con la ficha desplegada) no debe subir hasta la barra de la hora del iPhone
    const hoja = await page.locator('#modalDia .modal-content').boundingBox();
    const alto = page.viewportSize().height;
    ok(hoja && hoja.y >= 8 && hoja.y + hoja.height <= alto + 1, `${etiqueta}: la ventana del día deja libre la parte de arriba (de ${Math.round(hoja?.y ?? -1)} a ${Math.round((hoja?.y ?? 0) + (hoja?.height ?? 0))} px de ${alto})`);
    const texto = (await ficha.innerText()).replace(/\s+/g, ' ').trim();
    console.log(`   lo que muestra el ojito: ${texto}`);

    if (esIntegrante) ok(!/prueba|p[eé]rez/i.test(texto) && /ubicaci/i.test(texto) && /hora/i.test(texto), `${etiqueta}: el ojito muestra ubicación y hora, sin el nombre del cliente`);
    else ok(/cliente prueba/i.test(texto) && /ubicaci/i.test(texto) && /hora/i.test(texto), `${etiqueta}: el ojito muestra nombre, ubicación y hora`);
    if (esAdmin) ok(/tel[eé]fono/i.test(texto) && /899/.test(texto), `${etiqueta}: el administrador sí ve el teléfono`);
    else ok(!/tel[eé]fono/i.test(texto) && !/899/.test(texto) && !/contrataci[oó]n completa/i.test(texto), `${etiqueta}: NO aparece el teléfono del cliente`);

    const dia = await page.evaluate(async f => (await fetch('/Agenda/Dia?fecha=' + f)).json(), fecha);
    if (esIntegrante) {
        ok(dia.eventos.every(x => x.cliente === 'Cliente'), `${etiqueta}: el servidor manda "Cliente" en lugar del nombre`);
        const textos = await page.evaluate(async id => {
            const leer = async u => (await fetch(u)).text();
            return { inicio: await leer('/'), ics: await leer('/Agenda/IcsProximos'), ics1: await leer('/Agenda/Ics/' + id) };
        }, ID_PRUEBA);
        ok(!/Cliente Prueba|P[eé]rez/.test(textos.inicio), `${etiqueta}: Inicio no muestra nombres de clientes`);
        ok(!/Cliente Prueba|P[eé]rez/.test(textos.ics + textos.ics1) && /SUMMARY:.*Cliente/.test(textos.ics),
            `${etiqueta}: el archivo para el calendario del celular dice "Cliente"`);
    }
    const e = esIntegrante ? dia.eventos[0] : dia.eventos.find(x => x.cliente.includes('Cliente Prueba'));
    ok(esAdmin ? !!e.telefono : (!e.telefono && !e.whatsapp && !e.urlDetalle),
        `${etiqueta}: el servidor ${esAdmin ? 'sí envía' : 'NO envía'} el teléfono (${e.telefono ?? 'nada'})`);
    ok(page.errores.length === 0, `${etiqueta}: agenda sin errores de JavaScript ${page.errores.join(' | ')}`);
}

// Teléfono de los clientes: solo el administrador lo ve, en cualquier sección
const TEL = /899\s?123\s?4567|8991234567/;
async function revisarTelefonos(page, usuario, esAdmin, etiqueta) {
    await entrar(page, usuario);
    const ev = await page.evaluate(async () => {
        const d = await (await fetch('/Agenda/Eventos?start=2025-01-01T00:00:00&end=2031-01-01T00:00:00&canceladas=false')).json();
        return d.find(x => (x.title || '').includes('Cliente Prueba'));
    });
    const id = ev.id, fecha = ev.start.substring(0, 10);
    const leer = async ruta => { const r = await page.request.get(B + ruta); return { bien: r.ok(), texto: await r.text() }; };
    const det = await leer(`/Contrataciones/Detalle/${id}`);
    const cid = (det.texto.match(/\/Clientes\/Detalle\/(\d+)/) || [])[1];
    ok(det.bien && !!cid, `${etiqueta}: abre la contratación ${id} y su cliente ${cid}`);

    if (!esAdmin) {
        // Guardar sin ver el teléfono no lo borra (el administrador lo comprueba después)
        await page.goto(`${B}/Clientes/Editar/${cid}`);
        await Promise.all([
            page.waitForURL(u => /\/Clientes\/Detalle\//.test(new URL(u).pathname), { timeout: 15000 }),
            page.click('main form.form-em button[type=submit]')
        ]);
        ok(true, `${etiqueta}: guarda los datos del cliente sin ver su teléfono`);
        await page.goto(`${B}/Contrataciones/Editar/${id}`);
        await Promise.all([
            page.waitForURL(u => /\/Contrataciones\/Detalle\//.test(new URL(u).pathname), { timeout: 15000 }),
            page.click('#formContratacion button[type=submit]')
        ]);
        ok(true, `${etiqueta}: guarda la contratación sin ver el teléfono`);
    }

    const rutas = ['/', '/Clientes', '/Clientes?q=899123', `/Clientes/Detalle/${cid}`, `/Clientes/Editar/${cid}`,
        '/Contrataciones?vista=todas', '/Contrataciones?vista=todas&q=899123', `/Contrataciones/Detalle/${id}`,
        `/Contrataciones/Editar/${id}`, '/Contrataciones/Crear', '/Contrataciones/Exportar',
        '/Consultas/Responder?clave=proxima', '/Consultas/Responder?clave=clientes-deben', '/Consultas/Responder?clave=pendientes-confirmar',
        '/Solicitudes', `/Agenda/Dia?fecha=${fecha}`];
    const con = [];
    for (const ruta of rutas) {
        const { bien, texto: crudo } = await leer(ruta);
        if (!bien) { ok(false, `${etiqueta}: ${ruta} no abrió`); continue; }
        // Se ignoran el ejemplo del campo ("899 123 4567") y el texto que uno mismo escribió en el buscador
        const texto = crudo.replace(/placeholder="[^"]*"/g, '').replace(/<input[^>]*name="q"[^>]*>/g, '');
        if (TEL.test(texto) || texto.includes('wa.me/')) con.push(ruta);
        if (ruta.includes('q=899123'))
            ok(texto.includes('Cliente Prueba') === esAdmin, `${etiqueta}: buscar por teléfono en ${ruta.split('?')[0]} ${esAdmin ? 'encuentra' : 'no encuentra'} al cliente`);
    }
    if (esAdmin) {
        const deben = ['/Clientes', `/Clientes/Detalle/${cid}`, `/Contrataciones/Detalle/${id}`, '/Contrataciones/Exportar',
            '/Consultas/Responder?clave=clientes-deben', `/Agenda/Dia?fecha=${fecha}`];
        const faltan = deben.filter(r => !con.includes(r));
        ok(faltan.length === 0, `${etiqueta}: ve el teléfono y el WhatsApp del cliente ${faltan.length ? '(falta en ' + faltan.join(', ') + ')' : 'en todas las secciones (y se conservó al editar)'}`);
    } else {
        ok(con.length === 0, `${etiqueta}: el teléfono del cliente no aparece en ninguna de ${rutas.length} secciones${con.length ? ' (sí aparece en ' + con.join(', ') + ')' : ''}`);
    }
    await page.goto(`${B}/Clientes/Detalle/${cid}`);
    await page.screenshot({ path: `capturas/cliente-${nombreArchivo(etiqueta)}.png` });
    ok(page.errores.length === 0, `${etiqueta}: sin errores de JavaScript ${page.errores.join(' | ')}`);
}

// Recorre la app como en el celular y revisa los ajustes de rendimiento
async function recorrer(page, nombre) {
    await entrar(page, 'alain');
    const paginas = ['/', '/Agenda', '/Contrataciones', '/Contrataciones/Crear', '/Clientes', '/Consultas', '/Calculadora',
        '/Documentos', '/Integrantes', '/Finanzas', '/Finanzas/PorEvento', '/Finanzas/Gastos', '/Solicitudes', '/Solicitudes/Probar',
        '/Usuarios', '/Bitacora', '/Cuenta/CambiarContrasena'];
    for (const p of paginas) {
        const t0 = Date.now();
        const r = await page.goto(B + p, { waitUntil: 'load' });
        const ms = Date.now() - t0;
        const ancho = await page.evaluate(() => {
            const w = document.documentElement.clientWidth;
            const fuera = [...document.querySelectorAll('body *')]
                .filter(el => { const c = el.getBoundingClientRect(); return c.width > 0 && c.right > w + 1 && getComputedStyle(el).position !== 'fixed'; })
                .slice(0, 4).map(el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
            return { sobra: document.documentElement.scrollWidth - w, fuera };
        });
        ok(r.ok(), `${nombre} ${p} carga en ${ms} ms`);
        ok(ancho.sobra <= 1, `${nombre} ${p} cabe a lo ancho${ancho.sobra > 1 ? ` (se sale ${ancho.sobra}px: ${ancho.fuera.join(', ')})` : ''}`);
        if (ancho.sobra > 1) await page.screenshot({ path: `capturas/ancho-${nombreArchivo(nombre + p)}.png`, fullPage: true });
    }
    ok(page.errores.length === 0, `${nombre}: ninguna página con errores de JavaScript ${page.errores.join(' | ')}`);
    ok(page.externos.size === 0, `${nombre}: no depende de otros servidores (${[...page.externos].join(', ') || 'ninguno'})`);

    await page.goto(B + '/');
    const vp = await page.getAttribute('meta[name=viewport]', 'content');
    ok(/user-scalable=no/.test(vp) && /maximum-scale=1/.test(vp), `${nombre}: sin zoom por doble toque`);
    const estilo = await page.evaluate(async () => {
        const css = el => { const s = getComputedStyle(document.querySelector(el)); return s.backdropFilter || s.webkitBackdropFilter || 'none'; };
        await document.fonts.ready;
        return {
            topbar: css('.topbar'), nav: css('.nav-inferior'),
            fondo: getComputedStyle(document.body).backgroundAttachment,
            fuente: [...document.fonts].filter(f => f.family.replace(/["']/g, '') === 'Manrope').map(f => f.status)
        };
    });
    ok(estilo.topbar === 'none' && estilo.nav === 'none', `${nombre}: barras sin desenfoque pesado (${estilo.topbar} / ${estilo.nav})`);
    ok(estilo.fondo !== 'fixed', `${nombre}: el fondo ya no se repinta al desplazar (${estilo.fondo})`);
    ok(estilo.fuente.includes('loaded'), `${nombre}: fuente Manrope propia cargada (${estilo.fuente.join(', ') || 'no declarada'})`);

    // Menú: abre y la última opción se ve completa
    await page.click('#btnMenuInferior');
    await page.waitForTimeout(450);
    const ultimo = page.locator('.nav-lateral a').last();
    await ultimo.scrollIntoViewIfNeeded();
    const cajaUltimo = await ultimo.boundingBox();
    const cajaPie = await page.locator('.sidebar-pie').boundingBox();
    ok(cajaUltimo && cajaPie && cajaUltimo.y + cajaUltimo.height <= cajaPie.y + 1,
        `${nombre}: la última opción del menú ("${(await ultimo.innerText()).trim()}") se ve completa`);
    await page.screenshot({ path: `capturas/menu-${nombreArchivo(nombre)}.png` });

    // Animación al cambiar de pestaña en la barra inferior (sin errores y hacia el lado correcto)
    await page.goto(B + '/');
    const animacion = async (destino, ruta) => {
        await page.waitForTimeout(1500); // tiempo para que el service worker traiga las pestañas
        const diag = await page.evaluate(async () => ({
            sw: 'serviceWorker' in navigator, control: !!navigator.serviceWorker?.controller,
            caches: await Promise.all((await caches.keys()).map(async k => k + ':' + (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname).join('|')))
        })).catch(err => ({ error: String(err) }));
        console.log(`   ${nombre} antes de tocar ${destino}: ${JSON.stringify(diag)}`);
        const t0 = Date.now();
        const [resp] = await Promise.all([
            page.waitForResponse(r => r.request().isNavigationRequest() && new URL(r.url()).pathname.toLowerCase() === ruta, { timeout: 15000 }),
            page.click(`.nav-inferior a[href="${destino}"]`)
        ]);
        await page.waitForURL(u => new URL(u).pathname.toLowerCase() === ruta, { timeout: 15000 });
        await page.waitForLoadState('load');
        const ms = Date.now() - t0;
        await page.waitForTimeout(500);
        return page.evaluate(() => ({
            sinVt: document.documentElement.classList.contains('sin-vt'),
            tipo: sessionStorage.getItem('em-ultima-animacion'),
            pastilla: (() => { const p = document.querySelector('.nav-inferior a.active .nav-pastilla'); return p ? getComputedStyle(p).display : 'no'; })()
        })).then(r => ({ ...r, ms, adelantada: !!resp.headers()['x-em-precarga'] }));
    };
    const ida = await animacion('/Agenda', '/agenda');
    const vuelta = await animacion('/', '/');
    ok(ida.sinVt || (ida.tipo === 'derecha' && vuelta.tipo === 'izquierda'),
        `${nombre}: animación al cambiar de sección (${ida.sinVt ? 'entrada suave, el navegador no tiene View Transitions' : `Inicio→Agenda: ${ida.tipo}, Agenda→Inicio: ${vuelta.tipo}`})`);
    ok(ida.pastilla === 'block' && vuelta.pastilla === 'block', `${nombre}: la pastilla dorada marca la pestaña activa`);
    ok(ida.adelantada && vuelta.adelantada, `${nombre}: las pestañas abren sin esperar al servidor (ya estaban traídas: ${ida.adelantada}/${vuelta.adelantada}; Agenda en ${ida.ms} ms, Inicio en ${vuelta.ms} ms)`);

    // "Atrás" instantáneo: la página no debe llevar no-store
    const r = await page.goto(B + '/');
    const cc = r.headers()['cache-control'] || '';
    ok(!/no-store/.test(cc), `${nombre}: la página permite "atrás" instantáneo (Cache-Control: ${cc})`);
    await page.screenshot({ path: `capturas/inicio-${nombreArchivo(nombre)}.png` });
}

const navegadorWebkit = await webkit.launch();
const navegadorChromium = await chromium.launch();
try {
    await parte('Crear usuarios de prueba', navegadorChromium, {}, async page => {
        await entrar(page, 'alain');
        await crearUsuario(page, 'Omar Prueba', 'omar', 'Colaborador', 'Omar');
        await crearUsuario(page, 'Andy Prueba', 'andy', 'Integrante', 'Andy');
    });
    await parte('iPhone · Administrador', navegadorWebkit, iphone, p => revisarAgenda(p, 'alain', true, 'iPhone · Administrador'));
    await parte('iPhone · Colaborador', navegadorWebkit, iphone, p => revisarAgenda(p, 'omar', false, 'iPhone · Colaborador'));
    await parte('iPhone · Integrante', navegadorWebkit, iphone, p => revisarAgenda(p, 'andy', false, 'iPhone · Integrante', true));
    await parte('Android · Integrante', navegadorChromium, android, p => revisarAgenda(p, 'andy', false, 'Android · Integrante', true));
    await parte('Teléfonos · Colaborador', navegadorWebkit, iphone, p => revisarTelefonos(p, 'omar', false, 'iPhone · Colaborador'));
    await parte('Teléfonos · Administrador', navegadorWebkit, iphone, p => revisarTelefonos(p, 'alain', true, 'iPhone · Administrador'));
    await parte('Recorrido iPhone (WebKit)', navegadorWebkit, iphone, p => recorrer(p, 'iPhone'));
    await parte('Recorrido Android (Chromium)', navegadorChromium, android, async p => {
        await recorrer(p, 'Android');
        ok(await p.evaluate(() => HTMLScriptElement.supports?.('speculationrules') === true), 'Android: precarga de páginas disponible (speculation rules)');
    });
} finally {
    await navegadorWebkit.close();
    await navegadorChromium.close();
}

console.log(fallos === 0 ? '\nTODO BIEN' : `\n${fallos} problema(s)`);
process.exit(fallos === 0 ? 0 : 1);
