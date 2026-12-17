'use strict';
// Código compartido por la página del encuestador y la del administrador:
// llamadas al servidor, mapa con los lotes, colores y conexión en vivo.

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const miles = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

// ---------------------------------------------------------------- servidor (Google Apps Script)
// La página vive en Cloudflare y el servidor en Google: son sitios distintos, así que no hay cookies.
// La sesión (rol, nombre y una firma que da el servidor) se guarda en el navegador.
// Cada página guarda su propia sesión (encuestador o admin), para que en un mismo navegador no se pisen.
const Sesion = {
  k: 'predios.sesion',
  usar(rol) { this.k = 'predios.sesion.' + rol; },
  leer() { try { return JSON.parse(localStorage.getItem(this.k) || 'null'); } catch { return null; } },
  guardar(s) { try { localStorage.setItem(this.k, JSON.stringify(s)); } catch { /* bloqueado */ } },
  borrar() { try { localStorage.removeItem(this.k); } catch { /* bloqueado */ } },
};

// Llama al servidor. Errores: e.red (sin señal o servidor ocupado: reintentar), e.estado 401 (volver a entrar),
// 403 (no permitido), 400 (datos no válidos).
async function api(accion, datos = {}) {
  if (!window.CONFIG || !CONFIG.servidor) throw Object.assign(new Error('Falta la dirección del servidor en config.js.'), { estado: 500 });
  const s = Sesion.leer();
  let r;
  try {
    // text/plain y sin cabeceras propias: así el navegador no hace la consulta previa que Google no responde
    r = await fetch(CONFIG.servidor, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ accion, token: s ? s.token : '' }, datos)),
    });
  } catch { throw Object.assign(new Error('Sin conexión con el servidor.'), { red: true }); }
  let d = null;
  try { d = await r.json(); } catch { /* Google devolvió una página de error */ }
  if (!d) throw Object.assign(new Error('El servidor no respondió bien (' + r.status + ').'), { red: true });
  if (!d.ok) {
    const estado = { auth: 401, prohibido: 403, invalido: 400 }[d.codigo] || 0;
    throw Object.assign(new Error(d.error || 'Error del servidor.'), { codigo: d.codigo, estado, red: !estado });
  }
  return d;
}

async function cargarJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('No se pudo cargar ' + url);
  return r.json();
}

// Sistema y navegador del celular, en corto (auditoría).
function navegadorCorto(ua = navigator.userAgent) {
  let so = '';
  let m;
  if ((m = /Android ([\d.]+)/.exec(ua))) so = 'Android ' + m[1];
  else if ((m = /(?:iPhone|CPU) OS ([\d_]+)/.exec(ua))) so = 'iOS ' + m[1].replace(/_/g, '.');
  else if (/Windows NT/.test(ua)) so = 'Windows';
  else if (/Mac OS X/.test(ua)) so = 'macOS';
  else if (/Linux/.test(ua)) so = 'Linux';
  const navs = [['SamsungBrowser', 'Samsung Internet'], ['EdgA?', 'Edge'], ['OPR', 'Opera'], ['Firefox', 'Firefox'], ['FxiOS', 'Firefox'],
    ['CriOS', 'Chrome'], ['Chrome', 'Chrome'], ['Version', 'Safari']];
  let nav = '';
  for (const [k, n] of navs) { const x = new RegExp('\\b' + k + '\\/(\\d+)').exec(ua); if (x) { nav = n + ' ' + x[1]; break; } }
  return [so, nav].filter(Boolean).join(' · ').slice(0, 80) || ua.slice(0, 80);
}

// Distancia en metros de un punto al polígono de un lote (0 si está dentro). Aproximación plana, buena a escala de barrio.
function distanciaALote(lat, lon, feature) {
  const k = 111320, kx = k * Math.cos((lat * Math.PI) / 180);
  const anillos = feature.geometry.type === 'Polygon' ? feature.geometry.coordinates : feature.geometry.coordinates.flat();
  let dentro = false, minimo = Infinity;
  for (const anillo of anillos) {
    const r = anillo.map(([x, y]) => [(x - lon) * kx, (y - lat) * k]);
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) dentro = !dentro;
      const dx = xj - xi, dy = yj - yi, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, (-xi * dx - yi * dy) / l2)) : 0;
      minimo = Math.min(minimo, Math.hypot(xi + t * dx, yi + t * dy));
    }
  }
  return dentro ? 0 : minimo;
}

// Dirección de una foto: en Google Drive (se ve si el navegador tiene abierta la cuenta de Google dueña de la carpeta)
// o, en el simulador de la PC, la copia local.
function urlFoto(f, miniatura) {
  if (window.CONFIG && CONFIG.simulador) return '/simulador/fotos/' + encodeURIComponent(f.archivo);
  return miniatura ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(f.driveId)}&sz=w400` : `https://drive.google.com/file/d/${encodeURIComponent(f.driveId)}/view`;
}

function cuando(iso) {
  const d = new Date(iso);
  const hora = d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? 'hoy ' + hora
    : d.toLocaleDateString('es-EC', { day: 'numeric', month: 'short' }) + ' ' + hora;
}

// La clave catastral tiene 23 dígitos: se muestra en grupos para poder leerla y dictarla.
const claveLegible = (c) => c.replace(/^(\d{8})(\d{3})(\d{3})(\d+)$/, '$1 $2 $3 $4');

// Aviso flotante. accion (opcional): { texto, alTocar } agrega un botón, p. ej. «Siguiente lote».
function aviso(texto, tipo, accion) {
  const el = $('#aviso');
  el.textContent = '';
  const t = document.createElement('span');
  t.textContent = texto;
  el.appendChild(t);
  if (accion) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = accion.texto;
    b.addEventListener('click', () => { el.className = 'aviso'; accion.alTocar(); });
    el.appendChild(b);
  }
  el.className = 'aviso visible' + (tipo ? ' ' + tipo : '') + (accion ? ' con-accion' : '');
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { el.className = 'aviso'; }, accion ? 6000 : 3500);
}

const iniciales = (nombre) => String(nombre).trim().split(/\s+/).slice(0, 2).map((p) => p[0] || '').join('').toUpperCase();
const fechaDe = (r) => r.recibido || r.fin || r.fecha;

// ---------------------------------------------------------------- estado compartido
const App = {
  encuestadores: [],     // [{ id, nombre, activo }]
  respuestas: new Map(), // id de lote -> respuesta
  lotes: new Map(),      // id de lote -> { feature, capa }
  modo: 'estado',        // por qué pregunta se colorea el mapa: 'estado' | 'uso'
  seleccionado: null,
  base: 'sat',
  mapa: null,
  alCambiar: () => {},   // lo define cada página: se llama cuando cambian las respuestas
};

function estiloLote(id) {
  const r = App.respuestas.get(id);
  const sat = App.base === 'sat';
  const sel = id === App.seleccionado;
  const borde = sel ? (sat ? '#00d5ff' : '#0b0b0b') : null;
  // filtro del panel por encuestador: lo de otros se ve como sin levantar, más tenue
  const filtrado = r && App.filtroEid && r.eid !== App.filtroEid;
  if (!r || filtrado) {
    return { color: borde || (sat ? '#ffffff' : '#52514e'), weight: sel ? 4 : 1, opacity: sel ? 1 : filtrado ? 0.4 : 0.85,
      fillColor: '#ffffff', fillOpacity: sat ? 0.06 : 0.3, dashArray: null };
  }
  const op = CATALOGO[App.modo].opciones.find((o) => o.id === r[App.modo]);
  // en el celular: lo propio con color fuerte; lo de otras personas, atenuado (o casi oculto con «solo los míos»)
  const ajeno = App.miEid && r.eid && r.eid !== App.miEid && !r.pendiente;
  return { color: borde || '#ffffff', weight: sel ? 4 : 1, opacity: ajeno && !sel ? 0.7 : 1,
    fillColor: op ? op.color : '#898781', fillOpacity: ajeno ? (App.soloMios ? 0.12 : 0.45) : 0.85, dashArray: r.pendiente && !sel ? '5 4' : null };
}
function repintar(id) {
  const l = App.lotes.get(id);
  if (l) l.capa.setStyle(estiloLote(id));
}
function repintarTodo() {
  for (const id of App.lotes.keys()) repintar(id);
}
function seleccionar(id) {
  const antes = App.seleccionado;
  App.seleccionado = id;
  if (antes != null) repintar(antes);
  if (id != null) { repintar(id); App.lotes.get(id).capa.bringToFront(); }
}

// ---------------------------------------------------------------- mapa
async function crearMapa({ alTocarLote, controlZoom }) {
  const [predios, zonas, vias] = await Promise.all([
    cargarJson('datos/predios.geojson'), cargarJson('datos/zonas.geojson'),
    cargarJson('datos/vias.geojson').catch(() => null), // la capa de vías es opcional
  ]);

  const mapa = L.map('mapa', { zoomControl: false, maxZoom: 21, zoomSnap: 0.5 });
  App.mapa = mapa;
  mapa.attributionControl.setPrefix('Leaflet');
  if (controlZoom) L.control.zoom({ position: 'topleft' }).addTo(mapa);

  const satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    // En esta zona Esri solo tiene imagen hasta el nivel 18; más cerca se amplía la misma imagen.
    maxNativeZoom: 18, maxZoom: 21, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics',
  }).addTo(mapa);
  const calles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 19, maxZoom: 21, attribution: '© colaboradores de OpenStreetMap',
  });

  const capaZonas = L.geoJSON(zonas, {
    interactive: false,
    style: () => ({ color: '#ffffff', weight: 2, dashArray: '2 7', fill: false, opacity: 0.9 }),
  }).addTo(mapa);

  const lienzo = L.canvas({ tolerance: 4, padding: 0.4 });
  const capaLotes = L.geoJSON(predios, {
    renderer: lienzo,
    style: (f) => estiloLote(f.id),
    onEachFeature: (f, capa) => {
      App.lotes.set(f.id, { feature: f, capa });
      capa.on('click', (e) => { L.DomEvent.stopPropagation(e); alTocarLote(f.id); });
    },
  }).addTo(mapa);

  // Vías a recorrer: línea amarilla con borde oscuro, por encima de los lotes. No reciben toques,
  // así que tocar sobre una vía sigue abriendo el lote que está debajo.
  const superpuestas = { 'Zonas de influencia': capaZonas };
  if (vias && vias.features.length) {
    mapa.createPane('vias');
    mapa.getPane('vias').style.zIndex = 420;
    mapa.getPane('vias').style.pointerEvents = 'none';
    const borde = L.geoJSON(vias, { pane: 'vias', interactive: false, style: { color: '#111a17', opacity: 0.55, lineCap: 'round', lineJoin: 'round' } });
    const centro = L.geoJSON(vias, { pane: 'vias', interactive: false, style: { color: '#ffd400', opacity: 0.9, lineCap: 'round', lineJoin: 'round' } });
    const capaVias = L.layerGroup([borde, centro]).addTo(mapa);
    const grosor = () => { // más gruesas al acercarse, para que se vean bien en la calle
      const z = mapa.getZoom();
      const w = z >= 19 ? 4 : z >= 17 ? 3 : z >= 15 ? 2 : 1.5; // finas: guían sin tapar los lotes
      borde.setStyle({ weight: w + 2 });
      centro.setStyle({ weight: w });
    };
    mapa.on('zoomend', grosor);
    mapa.whenReady(grosor);
    superpuestas['Vías a recorrer'] = capaVias;
    App.capaVias = capaVias;
  }

  App.controlCapas = L.control.layers({ 'Satélite': satelite, 'Calles': calles }, superpuestas,
    { position: 'topright', collapsed: true }).addTo(mapa);
  mapa.on('baselayerchange', (e) => {
    App.base = e.layer === satelite ? 'sat' : 'calles';
    capaZonas.setStyle({ color: App.base === 'sat' ? '#ffffff' : '#0b0b0b' });
    repintarTodo();
  });

  mapa.fitBounds(capaLotes.getBounds(), { padding: [10, 10] });
  return mapa;
}

// Nombre actual del encuestador de una respuesta (si el administrador lo renombró, sale el nombre nuevo).
function nombreEnc(r) {
  const e = App.encuestadores.find((x) => x.id === r.eid);
  return e ? e.nombre : r.encuestador || '';
}

// Busca lotes por clave catastral o gid (se ignoran espacios). Devuelve hasta "max" ids.
function buscarLotes(texto, max = 8) {
  const q = String(texto).replace(/\s+/g, '');
  if (q.length < 3) return [];
  const encontrados = [];
  for (const [id, l] of App.lotes) {
    const p = l.feature.properties;
    if (p.claves.some((c) => c.includes(q)) || p.gids.some((g) => String(g) === q)) encontrados.push(id);
    if (encontrados.length >= max) break;
  }
  return encontrados;
}

function irALote(id, maxZoom = 19) {
  const l = App.lotes.get(id);
  if (l) App.mapa.fitBounds(l.capa.getBounds(), { maxZoom, padding: [60, 60], animate: false });
}

// ---------------------------------------------------------------- respuestas y conexión en vivo
function conteos(pregunta) {
  const c = {};
  for (const o of CATALOGO[pregunta].opciones) c[o.id] = 0;
  for (const r of App.respuestas.values()) if (c[r[pregunta]] !== undefined) c[r[pregunta]]++;
  return c;
}

// Sincronización: cada fila de la hoja "envios" es un registro con número consecutivo (seq). El navegador
// recuerda hasta cuál tiene y pide solo lo nuevo. Si el administrador reinicia (cambia "version"), se pide todo.
const Sinc = { seq: 0, version: '', enCurso: null, ultimaVez: 0 };

function ponerEncuestadores(lista) {
  const antes = JSON.stringify(App.encuestadores);
  App.encuestadores = lista || [];
  return JSON.stringify(App.encuestadores) !== antes;
}

function sincronizar() {
  if (Sinc.enCurso) return Sinc.enCurso;
  Sinc.enCurso = api('cambios', { desde: Sinc.seq, version: Sinc.version }).then((d) => {
    let cambio = ponerEncuestadores(d.encuestadores);
    if (d.completo) {
      App.respuestas = new Map(d.respuestas.map((r) => [r.id, r]));
      if (App.superponerPendientes) App.superponerPendientes();
      repintarTodo();
      cambio = true;
    } else if (d.cambios.length) {
      const tocados = new Set();
      for (const r of d.cambios) {
        if (r.t === 'borrado') App.respuestas.delete(r.id); else App.respuestas.set(r.id, r);
        tocados.add(r.id);
      }
      if (App.superponerPendientes) App.superponerPendientes();
      for (const id of tocados) repintar(id);
      cambio = true;
    }
    Sinc.seq = d.seq;
    Sinc.version = d.version;
    Sinc.ultimaVez = Date.now();
    if (cambio) App.alCambiar();
    return d;
  }).finally(() => { Sinc.enCurso = null; });
  return Sinc.enCurso;
}
const recargarRespuestas = () => { Sinc.version = ''; return sincronizar(); };

// Mantiene los datos al día consultando cada "cadaMs" (y al volver a la app o recuperar la señal).
// alEstado(true|false): hay o no conexión. alSinSesion(): hay que volver a entrar.
function conectarEnVivo({ alEstado, alSinSesion, alConectados, cadaMs = 20000 }) {
  let detenido = false;
  function consultar() {
    return sincronizar().then((d) => {
      alEstado(true);
      if (d.conectados && alConectados) alConectados(d.conectados);
    }).catch((e) => {
      if (e.estado === 401) { detenido = true; if (alSinSesion) alSinSesion(); return; }
      alEstado(false);
      Sinc.ultimaVez = Date.now() - cadaMs + 5000; // si falló, reintentar en 5 s y no en el intervalo completo
    });
  }
  const reloj = setInterval(() => {
    if (!detenido && !document.hidden && Date.now() - Sinc.ultimaVez >= cadaMs) consultar();
  }, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !detenido) consultar(); });
  window.addEventListener('online', () => { if (!detenido) consultar(); });
  window.addEventListener('offline', () => alEstado(false));
  function reabrir() { detenido = false; return consultar(); }
  reabrir();
  return { reabrir, consultar, cerrar: () => { detenido = true; clearInterval(reloj); } };
}

// Instalable y usable sin señal (no en el simulador de la PC, para que las pruebas vean siempre lo último).
if ('serviceWorker' in navigator && window.CONFIG && !CONFIG.simulador && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
