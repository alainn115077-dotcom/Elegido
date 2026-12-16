// ELEGIDO MANAGER · comportamiento general de la interfaz
(function () {
    'use strict';

    // Menú lateral en móvil
    const btnMenu = document.getElementById('btnMenu');
    const velo = document.getElementById('sidebarVelo');
    if (btnMenu) btnMenu.addEventListener('click', () => document.body.classList.toggle('menu-abierto'));
    if (velo) velo.addEventListener('click', () => document.body.classList.remove('menu-abierto'));
    const btnMenuInf = document.getElementById('btnMenuInferior');
    if (btnMenuInf) btnMenuInf.addEventListener('click', () => document.body.classList.toggle('menu-abierto'));

    // Tablas: en celular cada fila se vuelve tarjeta; cada celda toma el título de su columna
    document.querySelectorAll('table.tabla-em').forEach(tabla => {
        const titulos = Array.from(tabla.querySelectorAll('thead th')).map(th => th.textContent.trim());
        tabla.querySelectorAll('tbody tr').forEach(tr => {
            let i = 0;
            Array.from(tr.children).forEach(td => {
                const t = titulos[i] || '';
                if (!td.hasAttribute('data-label')) td.setAttribute('data-label', t);
                if (!t) td.classList.add('celda-sin-titulo');
                i += td.colSpan || 1;
            });
        });
        tabla.classList.add('tabla-apilable');
    });

    // Avisos de éxito / error
    document.querySelectorAll('.toast').forEach(t => bootstrap.Toast.getOrCreateInstance(t).show());

    // Filas clicables en tablas
    document.addEventListener('click', e => {
        const fila = e.target.closest('tr.fila-click');
        if (!fila || e.target.closest('a, button, form, input, select')) return;
        const url = fila.dataset.href;
        if (url) window.location.href = url;
    });

    // Confirmación antes de acciones destructivas
    document.addEventListener('submit', e => {
        const form = e.target;
        const msg = form.getAttribute('data-confirmar');
        if (msg && !window.confirm(msg)) e.preventDefault();
    });

    // Mensajes preparados de WhatsApp (enlaces wa.me, sin API)
    const modalEl = document.getElementById('modalWhatsApp');
    if (modalEl) {
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        const txt = document.getElementById('waMensaje');
        const abrir = document.getElementById('waAbrir');
        let telefono = '';

        const actualizar = () => {
            abrir.href = 'https://wa.me/' + telefono + '?text=' + encodeURIComponent(txt.value);
        };
        txt.addEventListener('input', actualizar);
        abrir.addEventListener('click', () => setTimeout(() => modal.hide(), 300));

        document.addEventListener('click', e => {
            const btn = e.target.closest('[data-wa-mensaje]');
            if (!btn) return;
            e.preventDefault();
            telefono = btn.dataset.waTelefono || '';
            document.getElementById('waTitulo').textContent = btn.dataset.waTitulo || 'Mensaje de WhatsApp';
            document.getElementById('waDestino').textContent = btn.dataset.waDestino || telefono;
            txt.value = btn.dataset.waMensaje || '';
            actualizar();
            modal.show();
        });
    }
})();

// Teléfono con formato automático: 899 494 7922
document.addEventListener('input', e => {
    const el = e.target;
    if (!el.matches || !el.matches('[data-formato-telefono]')) return;
    let d = el.value.replace(/\D/g, '');
    if (d.length > 10 && d.startsWith('52')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
    d = d.slice(0, 10);
    el.value = d.length > 6 ? d.slice(0, 3) + ' ' + d.slice(3, 6) + ' ' + d.slice(6)
        : d.length > 3 ? d.slice(0, 3) + ' ' + d.slice(3) : d;
});

// App instalable: service worker (carga rápida + aviso sin conexión)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { }));
}

// iPhone: sin esto Safari no muestra el efecto al tocar (:active) en botones y tarjetas
document.addEventListener('touchstart', function () { }, { passive: true });

// Navegación más ágil: respuesta visual inmediata y precarga de la página al tocar/pasar el mouse
(function () {
    const barra = document.createElement('div');
    barra.id = 'barraCarga';
    document.body.appendChild(barra);

    const valido = a => a && a.href && a.origin === location.origin && !a.target && !a.hasAttribute('download') &&
        !a.getAttribute('href').startsWith('#') && !/\/(Exportar|Descargar|Ics|IcsProximos|Ver)\b|\/Respaldo|\/Cuenta\/Salir/i.test(a.pathname);

    // Precarga al tocar: en Chrome/Android lo hacen las "speculation rules" del layout; esto es el respaldo
    const reglas = window.HTMLScriptElement && HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules');
    if (!reglas) {
        const precargadas = new Set();
        const precargar = a => {
            if (!valido(a) || a.hasAttribute('data-no-precarga') || precargadas.has(a.href) || precargadas.size > 30) return;
            precargadas.add(a.href);
            const l = document.createElement('link');
            l.rel = 'prefetch'; l.href = a.href;
            document.head.appendChild(l);
        };
        document.addEventListener('touchstart', e => precargar(e.target.closest('a')), { passive: true });
        document.addEventListener('mouseover', e => precargar(e.target.closest('a')), { passive: true });
    }

    const cargando = () => { barra.classList.remove('activa'); void barra.offsetWidth; barra.classList.add('activa'); };

    // Pestañas al instante: el service worker trae por adelantado las páginas de la barra inferior,
    // así al tocarlas se abren sin esperar al servidor (las copias duran un minuto y se borran al guardar algo)
    const sw = () => navigator.serviceWorker && navigator.serviceWorker.controller;
    const precargar = (urls) => { const c = sw(); if (c && urls.length) c.postMessage({ tipo: 'precargar', urls }); };
    const nav = document.querySelector('.nav-inferior');
    const pestanas = () => nav ? [...nav.querySelectorAll('a[href]')].filter(a => !a.classList.contains('active') && valido(a)).map(a => a.href) : [];
    const precargarPestanas = () => setTimeout(() => precargar(pestanas()), 400);
    if (document.readyState === 'complete') precargarPestanas(); else window.addEventListener('load', precargarPestanas);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') precargarPestanas(); });
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', precargarPestanas);
    // Opciones del menú: se piden en cuanto el dedo toca, antes de soltar
    document.addEventListener('touchstart', e => {
        const a = e.target.closest('.nav-lateral a, .nav-inferior a');
        if (valido(a)) precargar([a.href]);
    }, { passive: true });

    // Al tocar una pestaña se marca en ese instante (sin esperar a que cargue la página)
    const activaOriginal = nav && nav.querySelector('a.active');
    if (nav) nav.addEventListener('click', e => {
        const a = e.target.closest('a');
        if (!valido(a) || e.defaultPrevented || a.classList.contains('nav-inferior-nueva')) return;
        nav.querySelectorAll('a.active').forEach(x => x.classList.remove('active', 'tocada'));
        a.classList.add('active', 'tocada');
    });
    document.addEventListener('click', e => {
        const a = e.target.closest('a');
        if (valido(a) && !e.defaultPrevented && !e.metaKey && !e.ctrlKey) {
            document.body.classList.remove('menu-abierto');
            cargando();
        }
    });
    document.addEventListener('submit', e => { if (!e.defaultPrevented) cargando(); });

    // "Atrás" instantáneo: el celular guarda la página en memoria (bfcache). Si mientras tanto se guardó
    // algo (cualquier formulario) o pasó mucho tiempo, se recarga para no mostrar datos viejos.
    const MARCA = 'em-cambio';
    const cargadaEn = Date.now();
    document.addEventListener('submit', e => {
        if ((e.target.method || '').toLowerCase() === 'post') {
            try { sessionStorage.setItem(MARCA, String(Date.now())); } catch { }
            const c = sw(); if (c) c.postMessage({ tipo: 'olvidar' }); // se guardó algo: nada de copias viejas
        }
    }, true);
    window.addEventListener('pageshow', e => {
        barra.classList.remove('activa');
        document.body.classList.remove('menu-abierto');
        if (!e.persisted) return;
        // Al regresar con "atrás", la pestaña marcada vuelve a ser la de esta página
        if (nav) {
            nav.querySelectorAll('a.active, a.tocada').forEach(x => x.classList.remove('active', 'tocada'));
            if (activaOriginal) activaOriginal.classList.add('active');
        }
        precargarPestanas();
        let ultimo = 0;
        try { ultimo = Number(sessionStorage.getItem(MARCA)) || 0; } catch { }
        if (ultimo > cargadaEn || Date.now() - cargadaEn > 10 * 60 * 1000) location.reload();
    });
})();
