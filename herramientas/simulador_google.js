'use strict';
// Simulador de Google para probar la app en esta PC, sin publicar nada.
// Ejecuta el MISMO servidor_google/Code.gs con imitaciones de Sheets, Drive, Cache, etc., y sirve la carpeta app/.
//   node herramientas/simulador_google.js            → http://localhost:8795/   y   http://localhost:8795/admin.html
// Variables opcionales: PUERTO, LATENCIA_MS (demora de cada respuesta, para parecerse a Google; por defecto 500),
// DATOS_SIM (carpeta donde guarda la hoja y las fotos simuladas; por defecto ./simulador_datos).

const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const APP = path.join(RAIZ, 'app');
const PUERTO = Number(process.env.PUERTO || 8795);
const LATENCIA = Number(process.env.LATENCIA_MS ?? 500);
const DATOS = path.resolve(process.env.DATOS_SIM || path.join(RAIZ, 'simulador_datos'));
const ARCH_ESTADO = path.join(DATOS, 'estado.json');
const DIR_FOTOS = path.join(DATOS, 'fotos');
fs.mkdirSync(DIR_FOTOS, { recursive: true });

// ---------------------------------------------------------------- estado persistente (hojas y propiedades)
let estado = { hojas: {}, props: {} };
if (fs.existsSync(ARCH_ESTADO)) estado = JSON.parse(fs.readFileSync(ARCH_ESTADO, 'utf8'));
function guardarEstado() {
  fs.writeFileSync(ARCH_ESTADO + '.tmp', JSON.stringify(estado));
  fs.renameSync(ARCH_ESTADO + '.tmp', ARCH_ESTADO);
}

// ---------------------------------------------------------------- imitaciones de los servicios de Google
const aBytes = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b)); // Apps Script usa bytes con signo
const deBytes = (arr) => Buffer.from(arr.map((b) => b & 0xff));

function Rango(hoja, fila, col, nf = 1, nc = 1) {
  const filas = () => estado.hojas[hoja.nombre];
  return {
    getValues() {
      const out = [];
      for (let i = 0; i < nf; i++) {
        const f = filas()[fila - 1 + i] || [];
        out.push(Array.from({ length: nc }, (_, j) => (f[col - 1 + j] ?? '')));
      }
      return out;
    },
    setValues(vals) {
      vals.forEach((v, i) => {
        const f = filas()[fila - 1 + i] || (filas()[fila - 1 + i] = []);
        v.forEach((x, j) => { f[col - 1 + j] = x; });
      });
      return this;
    },
    setValue(v) { return this.setValues([[v]]); },
    setNumberFormat() { return this; },
  };
}
function Hoja(nombre) {
  const h = {
    nombre,
    getName: () => h.nombre,
    setName(n) { estado.hojas[n] = estado.hojas[h.nombre]; delete estado.hojas[h.nombre]; h.nombre = n; return h; },
    getLastRow: () => estado.hojas[h.nombre].length,
    getRange: (f, c, nf, nc) => Rango(h, f, c, nf, nc),
    appendRow(fila) { estado.hojas[h.nombre].push(fila.map(String)); return h; },
    setFrozenRows() { return h; },
  };
  return h;
}
const Libro = {
  getSheetByName: (n) => (estado.hojas[n] ? Hoja(n) : null),
  insertSheet(n) { estado.hojas[n] = []; return Hoja(n); },
  getUrl: () => 'http://localhost:' + PUERTO + '/simulador/hoja',
  getName: () => 'Levantamiento de predios (simulado)',
};
function Archivo(nombre) { return { getId: () => 'sim-' + nombre.replace(/[^\w-]/g, ''), getName: () => nombre }; }
const Carpeta = {
  getId: () => 'carpeta-sim',
  getUrl: () => 'http://localhost:' + PUERTO + '/simulador/fotos/',
  getFilesByName(nombre) {
    const hay = fs.existsSync(path.join(DIR_FOTOS, nombre));
    let dado = false;
    return { hasNext: () => hay && !dado, next: () => { dado = true; return Archivo(nombre); } };
  },
  createFile(blob) { fs.writeFileSync(path.join(DIR_FOTOS, blob.nombre), deBytes(blob.bytes)); return Archivo(blob.nombre); },
};
const cache = new Map();
const formato = (fecha, tz, f) => {
  const d = new Date(fecha.getTime() - 5 * 3600000); // America/Guayaquil = UTC-5 todo el año
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return f.replace('yyyy', d.getUTCFullYear()).replace('MM', p(d.getUTCMonth() + 1)).replace('dd', p(d.getUTCDate()))
    .replace('HH', p(d.getUTCHours())).replace('mm', p(d.getUTCMinutes())).replace('ss', p(d.getUTCSeconds()));
};
const contexto = {
  console,
  SpreadsheetApp: { getActiveSpreadsheet: () => Libro },
  DriveApp: { getFolderById: () => Carpeta, createFolder: () => Carpeta },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  CacheService: {
    getScriptCache: () => ({
      get: (k) => { const e = cache.get(k); return e && e.hasta > Date.now() ? e.v : null; },
      put: (k, v, s = 600) => cache.set(k, { v: String(v), hasta: Date.now() + s * 1000 }),
      getAll(ks) { const o = {}; for (const k of ks) { const v = this.get(k); if (v !== null) o[k] = v; } return o; },
    }),
  },
  PropertiesService: {
    getScriptProperties: () => ({ getProperty: (k) => estado.props[k] ?? null, setProperty: (k, v) => { estado.props[k] = String(v); } }),
  },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    computeHmacSha256Signature: (t, k) => aBytes(crypto.createHmac('sha256', k).update(t).digest()),
    base64EncodeWebSafe: (b) => deBytes(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64Decode: (s) => aBytes(Buffer.from(s, 'base64')),
    newBlob: (bytes, tipo, nombre) => ({ bytes, tipo, nombre }),
    formatDate: formato,
  },
  ContentService: { createTextOutput: (s) => ({ contenido: s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Logger: { log: (...a) => console.log(...a) },
};
vm.createContext(contexto);
vm.runInContext(fs.readFileSync(path.join(RAIZ, 'servidor_google', 'Code.gs'), 'utf8'), contexto, { filename: 'Code.gs' });
const CLAVE = /const CLAVE_ADMIN = '([^']*)'/.exec(fs.readFileSync(path.join(RAIZ, 'servidor_google', 'Code.gs'), 'utf8'))[1];

// ---------------------------------------------------------------- servidor web
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.geojson': 'application/geo+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg' };
let enCola = Promise.resolve(); // Apps Script con bloqueo: los envíos se atienden de a uno

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/exec' && req.method === 'POST') {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      enCola = enCola.then(() => {
        let cuerpo;
        try {
          cuerpo = contexto.doPost({ postData: { contents: Buffer.concat(partes).toString('utf8') } }).contenido;
          guardarEstado();
        } catch (e) { cuerpo = JSON.stringify({ ok: false, codigo: 'error', error: String(e.message) }); }
        setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(cuerpo); }, LATENCIA);
      });
    });
    return;
  }
  if (url.pathname === '/exec') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(contexto.doGet().contenido); }
  if (url.pathname.startsWith('/simulador/fotos/')) {
    const f = path.join(DIR_FOTOS, path.basename(decodeURIComponent(url.pathname)));
    if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(fs.readFileSync(f)); }
  }
  if (url.pathname === '/config.js') { // la app apunta a este simulador
    res.writeHead(200, { 'Content-Type': TIPOS['.js'], 'Cache-Control': 'no-store' });
    return res.end("window.CONFIG = { servidor: '/exec', segundosConsulta: 20, segundosPanel: 10, simulador: true };");
  }
  const rel = url.pathname === '/' ? '/index.html' : url.pathname === '/admin' ? '/admin.html' : decodeURIComponent(url.pathname);
  const abs = path.normalize(path.join(APP, rel));
  if (!abs.startsWith(APP) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) { res.writeHead(404); return res.end('No encontrado'); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(abs)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(abs));
}).listen(PUERTO, () => {
  console.log(`\n  SIMULADOR DE GOOGLE (pruebas en esta PC; no publica nada)`);
  console.log(`    Encuestador:    http://localhost:${PUERTO}/`);
  console.log(`    Administrador:  http://localhost:${PUERTO}/admin.html   (clave: la de Code.gs, ${CLAVE})`);
  console.log(`    Datos simulados: ${DATOS}\n`);
});
