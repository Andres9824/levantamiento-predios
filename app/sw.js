// Service worker: la app (páginas, mapa de predios, vías) abre aunque no haya señal.
// Las respuestas sin señal ya las guarda la app en el teléfono; aquí solo se guardan los archivos de la página.
// Si cambia algún archivo de la app, subir el número de VERSION para que los celulares tomen la nueva.
const VERSION = 'predios-v1';
const ARCHIVOS = [
  './', 'index.html', 'admin.html', 'app.css', 'config.js', 'catalogo.js', 'comun.js', 'encuestador.js', 'admin.js',
  'manifest.webmanifest', 'icono.svg',
  'vendor/leaflet/leaflet.css', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png',
  'datos/predios.geojson', 'datos/zonas.geojson', 'datos/vias.geojson',
  'vendor/fuentes/archivo-latin-600-normal.woff2', 'vendor/fuentes/archivo-latin-700-normal.woff2',
  'vendor/fuentes/inter-latin-400-normal.woff2', 'vendor/fuentes/inter-latin-500-normal.woff2',
  'vendor/fuentes/inter-latin-600-normal.woff2', 'vendor/fuentes/inter-latin-700-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('predios-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Red primero (para recibir arreglos al momento); sin señal, la copia guardada.
// No toca lo que va a Google (servidor y fotos) ni a los mapas de fondo.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
