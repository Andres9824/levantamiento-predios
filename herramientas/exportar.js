'use strict';
// Exportación de resultados: CSV, GeoJSON y Shapefile (.zip), sin dependencias.
// Los campos tienen como máximo 10 caracteres para que sean iguales en los tres formatos
// (es el límite de nombres de campo del Shapefile/DBF).

const zlib = require('zlib');

// ---------------------------------------------------------------- columnas de la tabla de atributos
// tipo C = texto, N = número (ancho y decimales para el DBF)
const COLUMNAS = [
  { k: 'gid', t: 'N', w: 10, d: 0, desc: 'Identificador del predio en la capa original' },
  { k: 'clave_cat', t: 'C', desc: 'Clave catastral' },
  { k: 'zona', t: 'C', desc: 'Zona de influencia' },
  { k: 'area_m2', t: 'N', w: 12, d: 0, desc: 'Área del predio (m²)' },
  { k: 'levantado', t: 'C', desc: 'SI / NO' },
  { k: 'estado', t: 'C', desc: 'Estado del lote' },
  { k: 'uso_suelo', t: 'C', desc: 'Uso del suelo' },
  { k: 'tipo_equip', t: 'C', desc: 'Tipo de equipamiento (si el uso es Equipamiento)' },
  { k: 'uso_otro', t: 'C', desc: 'Uso del suelo escrito a mano (si el uso es Otro)' },
  { k: 'observ', t: 'C', desc: 'Observaciones' },
  { k: 'n_fotos', t: 'N', w: 3, d: 0, desc: 'Cantidad de fotos del predio' },
  { k: 'fotos', t: 'C', desc: 'Nombres de los archivos de foto (carpeta de fotos en Google Drive), separados por « ; »' },
  { k: 'fotos_url', t: 'C', desc: 'Enlaces de Google Drive de cada foto, en el mismo orden, separados por « ; »' },
  { k: 'enc_nombre', t: 'C', desc: 'Encuestador (username)' },
  { k: 'enc_id', t: 'C', desc: 'Identificador del encuestador' },
  { k: 'fecha', t: 'C', desc: 'Día del levantamiento (today)' },
  { k: 'inicio', t: 'C', desc: 'Hora en que se abrió el formulario del predio (start, reloj del celular)' },
  { k: 'fin', t: 'C', desc: 'Hora en que se pulsó Guardar (end, reloj del celular)' },
  { k: 'duracion_s', t: 'N', w: 8, d: 0, desc: 'Segundos entre inicio y fin' },
  { k: 'recibido', t: 'C', desc: 'Hora en que llegó al servidor (_submission_time)' },
  { k: 'envio', t: 'C', desc: 'inmediato / diferido (guardado sin señal y enviado después)' },
  { k: 'gps_lat', t: 'N', w: 13, d: 7, desc: 'Latitud GPS del celular al guardar (WGS84)' },
  { k: 'gps_lon', t: 'N', w: 13, d: 7, desc: 'Longitud GPS del celular al guardar (WGS84)' },
  { k: 'gps_alt', t: 'N', w: 9, d: 1, desc: 'Altitud GPS (m), si el celular la da' },
  { k: 'gps_prec', t: 'N', w: 8, d: 1, desc: 'Precisión GPS (m)' },
  { k: 'gps_hora', t: 'C', desc: 'Hora de la lectura GPS' },
  { k: 'gps_x', t: 'N', w: 12, d: 2, desc: 'Posición GPS en UTM 17S, este (m)' },
  { k: 'gps_y', t: 'N', w: 12, d: 2, desc: 'Posición GPS en UTM 17S, norte (m)' },
  { k: 'dist_m', t: 'N', w: 10, d: 1, desc: 'Distancia del GPS al predio (0 = estaba dentro)' },
  { k: 'en_predio', t: 'C', desc: 'SI si el GPS estaba dentro del predio o a menos de 30 m' },
  { k: 'device_id', t: 'C', desc: 'Identificador del celular (deviceid)' },
  { k: 'navegador', t: 'C', desc: 'Sistema y navegador del celular' },
  { k: 'n_version', t: 'N', w: 5, d: 0, desc: 'Cuántas veces se guardó este predio (1 = sin correcciones)' },
  { k: 'primer_lev', t: 'C', desc: 'Primera vez que se levantó el predio' },
  { k: 'primer_enc', t: 'C', desc: 'Quién lo levantó la primera vez' },
  { k: 'id_envio', t: 'N', w: 8, d: 0, desc: 'Número consecutivo del envío (_id)' },
  { k: 'uuid', t: 'C', desc: 'Identificador único del envío (_uuid)' },
  { k: 'version', t: 'C', desc: 'Versión del formulario (__version__)' },
];

const COLUMNAS_PUNTOS = ['gid', 'clave_cat', 'estado', 'uso_suelo', 'tipo_equip', 'n_fotos', 'enc_nombre', 'fin', 'gps_prec', 'gps_alt',
  'dist_m', 'en_predio', 'uuid'].map((k) => COLUMNAS.find((c) => c.k === k));

const COLUMNAS_HISTORIAL = [
  { k: 'id_envio', t: 'N' }, { k: 'accion', t: 'C' }, { k: 'recibido', t: 'C' },
  ...COLUMNAS.filter((c) => !['levantado', 'recibido', 'id_envio', 'n_version', 'primer_lev', 'primer_enc'].includes(c.k)),
  { k: 'borrado_por', t: 'C' },
];

// ---------------------------------------------------------------- UTM zona 17 sur (WGS84)
function utm17s(lon, lat) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2), e4 = e2 * e2, e6 = e4 * e2;
  const fi = (lat * Math.PI) / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(fi) ** 2);
  const T = Math.tan(fi) ** 2, C = ep2 * Math.cos(fi) ** 2;
  const A = Math.cos(fi) * (((lon + 81) * Math.PI) / 180);
  const M = a * ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * fi
    - ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * fi)
    + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * fi) - ((35 * e6) / 3072) * Math.sin(6 * fi));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  const y = k0 * (M + N * Math.tan(fi) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24
    + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720)) + 10000000;
  return [x, y];
}

// Distancia (m) de un punto a un polígono dado como lista de anillos (0 si está dentro).
function distanciaAPredio(px, py, anillos) {
  let dentro = false;
  let minimo = Infinity;
  for (const r of anillos) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) dentro = !dentro;
      const dx = xj - xi, dy = yj - yi;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((px - xi) * dx + (py - yi) * dy) / l2)) : 0;
      minimo = Math.min(minimo, Math.hypot(px - (xi + t * dx), py - (yi + t * dy)));
    }
  }
  return dentro ? 0 : minimo;
}

// ---------------------------------------------------------------- CSV
function csv(columnas, filas) {
  const celda = (v) => {
    if (v == null) return '';
    const s = String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [columnas.map((c) => c.k).join(';'), ...filas.map((f) => columnas.map((c) => celda(f[c.k])).join(';'))]
    .join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- Shapefile
// Corta un texto a maxBytes en UTF-8 sin partir una letra con tilde.
function cortarUtf8(texto, maxBytes) {
  let salida = '';
  let n = 0;
  for (const letra of texto) {
    const b = Buffer.byteLength(letra, 'utf8');
    if (n + b > maxBytes) break;
    salida += letra;
    n += b;
  }
  return Buffer.from(salida, 'utf8');
}
function caja(puntos) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of puntos) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return puntos.length ? [x0, y0, x1, y1] : [0, 0, 0, 0];
}

function dbf(columnas, filas) {
  const campos = columnas.map((c) => {
    if (c.t === 'N') return { ...c };
    let w = 1;
    for (const f of filas) if (f[c.k] != null) w = Math.max(w, Buffer.byteLength(String(f[c.k]), 'utf8'));
    return { ...c, w: Math.min(w, 254), d: 0 };
  });
  const largoReg = 1 + campos.reduce((s, c) => s + c.w, 0);
  const largoCab = 32 + 32 * campos.length + 1;
  const buf = Buffer.alloc(largoCab + largoReg * filas.length + 1, 0x20);
  buf.fill(0, 0, largoCab);
  const hoy = new Date();
  buf[0] = 0x03;
  buf[1] = hoy.getFullYear() - 1900; buf[2] = hoy.getMonth() + 1; buf[3] = hoy.getDate();
  buf.writeUInt32LE(filas.length, 4);
  buf.writeUInt16LE(largoCab, 8);
  buf.writeUInt16LE(largoReg, 10);
  campos.forEach((c, i) => {
    const o = 32 + 32 * i;
    buf.write(c.k, o, 10, 'ascii');
    buf.write(c.t, o + 11, 1, 'ascii');
    buf[o + 16] = c.w;
    buf[o + 17] = c.d || 0;
  });
  buf[largoCab - 1] = 0x0d;
  filas.forEach((f, n) => {
    let o = largoCab + n * largoReg + 1; // el primer byte (marca de borrado) queda en espacio
    for (const c of campos) {
      const v = f[c.k];
      if (v != null && v !== '') {
        if (c.t === 'N') {
          const s = Number(v).toFixed(c.d || 0);
          if (s.length <= c.w) buf.write(s.padStart(c.w), o, c.w, 'ascii');
        } else {
          cortarUtf8(String(v), c.w).copy(buf, o);
        }
      }
      o += c.w;
    }
  });
  buf[buf.length - 1] = 0x1a;
  return buf;
}

// geometrias: para polígonos, lista de anillos [[x,y],...] por registro; para puntos, [x,y]
function shp(tipo, geometrias) {
  const contenidos = geometrias.map((g) => {
    if (tipo === 1) {
      const b = Buffer.alloc(20);
      b.writeInt32LE(1, 0); b.writeDoubleLE(g[0], 4); b.writeDoubleLE(g[1], 12);
      return b;
    }
    const pts = g.flat();
    const b = Buffer.alloc(44 + 4 * g.length + 16 * pts.length);
    b.writeInt32LE(5, 0);
    caja(pts).forEach((v, i) => b.writeDoubleLE(v, 4 + 8 * i));
    b.writeInt32LE(g.length, 36);
    b.writeInt32LE(pts.length, 40);
    let inicio = 0;
    g.forEach((anillo, i) => { b.writeInt32LE(inicio, 44 + 4 * i); inicio += anillo.length; });
    let o = 44 + 4 * g.length;
    for (const [x, y] of pts) { b.writeDoubleLE(x, o); b.writeDoubleLE(y, o + 8); o += 16; }
    return b;
  });
  const cajaTotal = caja(geometrias.flatMap((g) => (tipo === 1 ? [g] : g.flat())));
  const cabecera = (largoBytes) => {
    const h = Buffer.alloc(100);
    h.writeInt32BE(9994, 0);
    h.writeInt32BE(largoBytes / 2, 24);
    h.writeInt32LE(1000, 28);
    h.writeInt32LE(tipo, 32);
    cajaTotal.forEach((v, i) => h.writeDoubleLE(v, 36 + 8 * i));
    return h;
  };
  const largoShp = 100 + contenidos.reduce((s, c) => s + 8 + c.length, 0);
  const partesShp = [cabecera(largoShp)];
  const shx = Buffer.alloc(100 + 8 * contenidos.length);
  cabecera(shx.length).copy(shx, 0);
  let offset = 100;
  contenidos.forEach((c, i) => {
    const rh = Buffer.alloc(8);
    rh.writeInt32BE(i + 1, 0);
    rh.writeInt32BE(c.length / 2, 4);
    partesShp.push(rh, c);
    shx.writeInt32BE(offset / 2, 100 + 8 * i);
    shx.writeInt32BE(c.length / 2, 104 + 8 * i);
    offset += 8 + c.length;
  });
  return { shp: Buffer.concat(partesShp), shx };
}

// ---------------------------------------------------------------- ZIP
const TABLA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(archivos) {
  const ahora = new Date();
  const hora = (ahora.getHours() << 11) | (ahora.getMinutes() << 5) | Math.floor(ahora.getSeconds() / 2);
  const dia = ((ahora.getFullYear() - 1980) << 9) | ((ahora.getMonth() + 1) << 5) | ahora.getDate();
  const locales = [];
  const centrales = [];
  let offset = 0;
  for (const { nombre, datos } of archivos) {
    const n = Buffer.from(nombre, 'utf8');
    const comp = zlib.deflateRawSync(datos);
    const crc = crc32(datos);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(hora, 10); lh.writeUInt16LE(dia, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(datos.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10); ch.writeUInt16LE(hora, 12); ch.writeUInt16LE(dia, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(datos.length, 24); ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    locales.push(lh, n, comp);
    centrales.push(ch, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(archivos.length, 8); fin.writeUInt16LE(archivos.length, 10);
  fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...locales, cd, fin]);
}

const PRJ_WGS84 = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

function capaShapefile(base, tipo, columnas, filas, geometrias, prj) {
  const { shp: s, shx } = shp(tipo, geometrias);
  return [
    { nombre: base + '.shp', datos: s },
    { nombre: base + '.shx', datos: shx },
    { nombre: base + '.dbf', datos: dbf(columnas, filas) },
    { nombre: base + '.prj', datos: Buffer.from(prj) },
    { nombre: base + '.cpg', datos: Buffer.from('UTF-8') },
  ];
}

function leeme(columnas) {
  return Buffer.from([
    'LEVANTAMIENTO DE PREDIOS - descripción de campos',
    '',
    'levantamiento_predios.shp : un polígono por predio (gid) de la capa original, en WGS 84 / UTM zona 17S.',
    'puntos_gps.shp            : un punto por predio levantado, en el lugar donde estaba el celular al guardar (UTM 17S).',
    'Horas en hora de Ecuador (UTC-5).',
    '',
    ...columnas.map((c) => `${c.k.padEnd(11)} ${c.desc || ''}`),
    '',
  ].join('\r\n'), 'utf8');
}

module.exports = { COLUMNAS, COLUMNAS_PUNTOS, COLUMNAS_HISTORIAL, utm17s, distanciaAPredio, csv, capaShapefile, zip, leeme, PRJ_WGS84 };
