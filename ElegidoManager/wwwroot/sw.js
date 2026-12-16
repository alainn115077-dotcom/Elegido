// ELEGIDO MANAGER · service worker
// • Las páginas (agenda, finanzas…) SIEMPRE se piden al servidor para que la información esté al día,
//   y con "navigation preload" la petición sale en paralelo mientras arranca el service worker.
// • Estilos, scripts, fuentes e imágenes con versión (?v=…) se sirven directo desde el celular, sin red.
// • Si no hay internet se muestra un aviso en lugar de la página de error del navegador.
const VERSION = 'em-v5';
// Páginas traídas por adelantado (pestañas de abajo y lo que se va a tocar): se usan una vez y duran poco
const PAGINAS = 'em-paginas';
const enCamino = new Map();   // url -> { t, promesa }
const OFFLINE = '/offline.html';
const PRECARGA = [OFFLINE, '/img/logo.svg', '/img/icono-192.png', '/lib/manrope/manrope-latin-wght-normal.woff2'];
const ESTATICO = /\.(css|js|svg|png|jpg|jpeg|webp|ico|woff2?)$/i;

self.addEventListener('install', e => {
    e.waitUntil(caches.open(VERSION).then(c => c.addAll(PRECARGA)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    e.waitUntil((async () => {
        const claves = await caches.keys();
        await Promise.all(claves.filter(k => k !== VERSION && k !== PAGINAS).map(k => caches.delete(k)));
        if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
        await self.clients.claim();
    })());
});

// Guarda un archivo con versión y borra las versiones viejas del mismo archivo
async function guardar(cache, req, resp) {
    const url = new URL(req.url);
    if (url.search) {
        for (const k of await cache.keys()) {
            const u = new URL(k.url);
            if (u.origin === url.origin && u.pathname === url.pathname && u.search !== url.search) await cache.delete(k);
        }
    }
    await cache.put(req, resp);
}

// ---------- Pestañas al instante ----------
async function olvidarPaginas() {
    enCamino.clear();
    await caches.delete(PAGINAS);
}

// Trae la página con la sesión del usuario y la guarda con la hora en que llegó
function traer(url, ttl) {
    const previa = enCamino.get(url);
    if (previa && Date.now() - previa.t < Math.min(ttl, 10000)) return previa.promesa;
    const promesa = fetch(url, { credentials: 'same-origin', redirect: 'manual', headers: { 'X-Precarga': '1' } })
        .then(async r => {
            if (!r.ok || r.redirected || r.type !== 'basic' || !(r.headers.get('content-type') || '').includes('text/html')) return null;
            const h = new Headers(r.headers);
            h.set('X-Em-Precarga', String(Date.now()));
            h.delete('content-encoding'); h.delete('content-length'); // el cuerpo ya viene descomprimido
            const lista = new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: h });
            const cache = await caches.open(PAGINAS);
            await cache.put(url, lista.clone());
            return lista;
        })
        .catch(() => null)
        .finally(() => setTimeout(() => { if (enCamino.get(url)?.promesa === promesa) enCamino.delete(url); }, 15000));
    enCamino.set(url, { t: Date.now(), promesa });
    return promesa;
}

// Devuelve la página traída por adelantado si es reciente (y la consume: cada copia se usa una sola vez)
async function paginaAdelantada(url, ttl) {
    const cache = await caches.open(PAGINAS);
    const guardada = await cache.match(url);
    if (guardada) {
        await cache.delete(url);
        const edad = Date.now() - Number(guardada.headers.get('X-Em-Precarga') || 0);
        if (edad >= 0 && edad < ttl) return guardada;
        return null;
    }
    const pendiente = enCamino.get(url);
    if (pendiente && Date.now() - pendiente.t < 8000) {
        const r = await pendiente.promesa;
        if (r) { await cache.delete(url); return r.clone(); }
    }
    return null;
}

const TTL_PAGINA = 60 * 1000; // una pestaña traída hace más de un minuto se vuelve a pedir al servidor

self.addEventListener('message', e => {
    const d = e.data || {};
    if (d.tipo === 'olvidar') { e.waitUntil(olvidarPaginas()); return; }
    if (d.tipo === 'precargar' && Array.isArray(d.urls)) {
        const urls = d.urls.map(u => { try { return new URL(u, self.location.origin); } catch { return null; } })
            .filter(u => u && u.origin === self.location.origin).slice(0, 6).map(u => u.href);
        e.waitUntil(Promise.all(urls.map(u => traer(u, TTL_PAGINA))));
    }
});

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);

    // Calendario desde CDN (solo si no está en la app): se guarda para la próxima vez
    if (url.hostname === 'cdn.jsdelivr.net') {
        e.respondWith(caches.open(VERSION).then(async cache => {
            const guardado = await cache.match(req);
            if (guardado) return guardado;
            const r = await fetch(req);
            if (r.ok || r.type === 'opaque') cache.put(req, r.clone());
            return r;
        }));
        return;
    }
    if (url.origin !== self.location.origin) return;

    // Páginas: del servidor (aprovechando la petición adelantada); sin conexión, aviso
    if (req.mode === 'navigate') {
        // Entrar o salir de la cuenta: se borra todo lo traído por adelantado
        if (url.pathname.toLowerCase().startsWith('/cuenta')) e.waitUntil(olvidarPaginas());
        e.respondWith((async () => {
            try {
                const lista = url.pathname.toLowerCase().startsWith('/cuenta') ? null : await paginaAdelantada(url.href, TTL_PAGINA);
                if (lista) {
                    e.waitUntil(Promise.resolve(e.preloadResponse).catch(() => { })); // la petición paralela del navegador no se usa
                    return lista;
                }
                const adelantada = await e.preloadResponse;
                if (adelantada) return adelantada;
                return await fetch(req);
            } catch {
                return (await caches.match(OFFLINE)) || Response.error();
            }
        })());
        return;
    }

    if (!ESTATICO.test(url.pathname) || url.pathname === '/sw.js') return;

    e.respondWith(caches.open(VERSION).then(async cache => {
        const guardado = await cache.match(req);
        // Con versión (?v=…): el contenido nunca cambia, no hace falta preguntar a la red
        if (guardado && url.search) return guardado;
        const red = fetch(req).then(r => {
            if (r.ok) guardar(cache, req, r.clone()).catch(() => { });
            return r;
        }).catch(() => guardado);
        return guardado || red;
    }));
});
