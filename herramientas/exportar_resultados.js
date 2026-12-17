'use strict';
// Descarga todo el levantamiento desde Google y crea en la carpeta "resultados":
//   - levantamiento_predios_shp_<fecha>.zip  (predios + puntos GPS, UTM 17S como la capa original)
//   - levantamiento_predios_<fecha>.geojson  (WGS84, todos los campos)
//   - levantamiento_predios_<fecha>.csv      (una fila por gid, separada por punto y coma)
//   - historial_envios_<fecha>.csv           (cada envío, corrección y borrado: la auditoría completa)
//   - respaldo_<fecha>.json                  (copia íntegra de lo que hay en Google)
// Uso:
//   node herramientas/exportar_resultados.js                    (descarga de Google: lee config.js y Code.gs)
//   node herramientas/exportar_resultados.js respaldo.json      (sin internet: usa un respaldo bajado del panel)

const fs = require('fs');
const path = require('path');
const X = require('./exportar.js');

const RAIZ = path.join(__dirname, '..');
const CATALOGO = require(path.join(RAIZ, 'app', 'catalogo.js'));
const predios = JSON.parse(fs.readFileSync(path.join(RAIZ, 'app', 'datos', 'predios.geojson'), 'utf8'));
const lotes = new Map(predios.features.map((f) => [f.id, f]));
const ARCH_UTM = path.join(RAIZ, 'capa', 'predios_utm.json');
const utm = fs.existsSync(ARCH_UTM) ? JSON.parse(fs.readFileSync(ARCH_UTM, 'utf8')) : null;
const PRJ_UTM = fs.existsSync(path.join(RAIZ, 'capa', 'predios.prj')) ? fs.readFileSync(path.join(RAIZ, 'capa', 'predios.prj'), 'utf8') : null;

// ---------------------------------------------------------------- obtener los datos
async function descargar() {
  const config = fs.readFileSync(path.join(RAIZ, 'app', 'config.js'), 'utf8');
  const servidor = process.env.SERVIDOR || (/servidor:\s*'([^']+)'/.exec(config) || [])[1];
  if (!servidor) throw new Error('Falta la dirección del servidor en app/config.js (servidor: \'https://script.google.com/.../exec\').');
  const clave = process.env.CLAVE_ADMIN || (/const CLAVE_ADMIN = '([^']*)'/.exec(fs.readFileSync(path.join(RAIZ, 'servidor_google', 'Code.gs'), 'utf8')) || [])[1];
  const llamar = async (cuerpo) => {
    const r = await fetch(servidor, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => null);
    if (!d) throw new Error('Google no respondió bien (' + r.status + ').');
    if (!d.ok) throw new Error(d.error || 'Error de Google');
    return d;
  };
  console.log('  Descargando de Google…');
  const { token } = await llamar({ accion: 'admin_entrar', clave });
  return llamar({ accion: 'historial', token });
}

// ---------------------------------------------------------------- armar las tablas (misma lógica que la versión local)
function procesar(datos) {
  const encuestadores = datos.encuestadores || [];
  const nombreDe = (r) => { const e = encuestadores.find((x) => x.id === r.eid); return e ? e.nombre : r.encuestador || ''; };
  const respuestas = new Map();
  const porLote = new Map();
  const historial = [];
  for (const r of datos.registros) {
    if (!lotes.has(r.id)) continue;
    historial.push(r);
    if (r.t === 'borrado') { respuestas.delete(r.id); continue; }
    // auditoría del GPS: posición en UTM y distancia al predio
    r.gps_x = r.gps_y = r.dist_m = null; r.en_predio = '';
    if (r.lat != null && r.lon != null) {
      const [x, y] = X.utm17s(r.lon, r.lat);
      r.gps_x = Math.round(x * 100) / 100; r.gps_y = Math.round(y * 100) / 100;
      const anillos = utm ? utm[String(lotes.get(r.id).properties.gids[0])] : null;
      if (anillos) { r.dist_m = Math.round(X.distanciaAPredio(x, y, anillos) * 10) / 10; r.en_predio = r.dist_m <= 30 ? 'SI' : 'NO'; }
    }
    respuestas.set(r.id, r);
    const h = porLote.get(r.id);
    if (h) h.n++; else porLote.set(r.id, { n: 1, primero: r });
  }
  const fechaLocal = (iso) => (iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/Guayaquil' }) : '');
  const linkDrive = (f) => (f.driveId ? `https://drive.google.com/file/d/${f.driveId}/view` : '');
  function campos(r) {
    const dur = r.inicio && r.fin ? Math.round((Date.parse(r.fin) - Date.parse(r.inicio)) / 1000) : null;
    const retraso = r.fin ? Date.parse(r.recibido) - Date.parse(r.fin) : 0;
    return {
      estado: CATALOGO.nombre('estado', r.estado),
      uso_suelo: CATALOGO.nombre('uso', r.uso),
      tipo_equip: r.tipo_equip ? CATALOGO.nombre('tipo_equip', r.tipo_equip) : '',
      uso_otro: r.uso_otro, observ: r.observ,
      n_fotos: (r.fotos || []).length,
      fotos: (r.fotos || []).map((f) => f.archivo).join(' ; '),
      fotos_url: (r.fotos || []).map(linkDrive).join(' ; '),
      enc_nombre: nombreDe(r), enc_id: r.eid || '',
      fecha: fechaLocal(r.fin || r.recibido).slice(0, 10), inicio: fechaLocal(r.inicio), fin: fechaLocal(r.fin),
      duracion_s: dur != null && dur >= 0 && dur < 86400 ? dur : null,
      recibido: fechaLocal(r.recibido), envio: retraso > 120000 ? 'diferido' : 'inmediato',
      gps_lat: r.lat, gps_lon: r.lon, gps_alt: r.alt, gps_prec: r.precision, gps_hora: fechaLocal(r.gps_hora),
      gps_x: r.gps_x, gps_y: r.gps_y, dist_m: r.dist_m, en_predio: r.en_predio,
      device_id: r.device || '', navegador: r.navegador || '',
      id_envio: r.n, uuid: r.uuid || '', version: r.version || '',
    };
  }
  const filas = [];
  for (const f of predios.features) {
    const r = respuestas.get(f.id);
    const h = porLote.get(f.id);
    f.properties.gids.forEach((gid, i) => {
      filas.push({
        gid, clave_cat: f.properties.claves[i], zona: f.properties.zona, area_m2: f.properties.area,
        levantado: r ? 'SI' : 'NO',
        ...(r ? campos(r) : {}),
        n_version: r && h ? h.n : null,
        primer_lev: r && h ? fechaLocal(h.primero.fin || h.primero.recibido) : '',
        primer_enc: r && h ? nombreDe(h.primero) : '',
        _lote: f,
      });
    });
  }
  filas.sort((a, b) => a.gid - b.gid);
  const filasHistorial = historial.map((r) => {
    const f = lotes.get(r.id);
    const base = { gid: f.properties.gids.join(' '), clave_cat: f.properties.claves[0], zona: f.properties.zona, area_m2: f.properties.area };
    if (r.t === 'borrado') return { ...base, accion: 'borrado', recibido: fechaLocal(r.recibido), borrado_por: r.por };
    return { ...base, accion: 'envio', ...campos(r) };
  });
  return { filas, filasHistorial, levantados: respuestas.size };
}

// ---------------------------------------------------------------- escribir los archivos
function escribir(datos, { filas, filasHistorial, levantados }) {
  const sello = new Date().toLocaleString('sv-SE', { timeZone: 'America/Guayaquil' }).slice(0, 16).replace(' ', '_').replace(':', 'h');
  const dir = path.join(RAIZ, 'resultados', sello);
  fs.mkdirSync(dir, { recursive: true });
  const sinInternos = ({ _lote, ...resto }) => resto;

  fs.writeFileSync(path.join(dir, `respaldo_${sello}.json`), JSON.stringify(datos));
  fs.writeFileSync(path.join(dir, `levantamiento_predios_${sello}.csv`), X.csv(X.COLUMNAS, filas));
  fs.writeFileSync(path.join(dir, `historial_envios_${sello}.csv`), X.csv(X.COLUMNAS_HISTORIAL.map((c) => (c.k === 'gid' ? { ...c, t: 'C' } : c)), filasHistorial));
  fs.writeFileSync(path.join(dir, `levantamiento_predios_${sello}.geojson`), JSON.stringify({
    type: 'FeatureCollection', name: 'levantamiento_predios',
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
    features: filas.map((f) => ({ type: 'Feature', properties: sinInternos(f), geometry: f._lote.geometry })),
  }));
  const archivos = [];
  if (utm && PRJ_UTM) {
    archivos.push(...X.capaShapefile('levantamiento_predios', 5, X.COLUMNAS, filas, filas.map((f) => utm[String(f.gid)]), PRJ_UTM));
    const conGps = filas.filter((f) => f.levantado === 'SI' && f.gps_x != null && f.gid === f._lote.properties.gids[0]);
    archivos.push(...X.capaShapefile('puntos_gps', 1, X.COLUMNAS_PUNTOS, conGps, conGps.map((f) => [f.gps_x, f.gps_y]), PRJ_UTM));
  } else {
    const anillos = (g) => (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat());
    archivos.push(...X.capaShapefile('levantamiento_predios', 5, X.COLUMNAS, filas, filas.map((f) => anillos(f._lote.geometry)), X.PRJ_WGS84));
  }
  archivos.push({ nombre: 'LEEME_campos.txt', datos: X.leeme(X.COLUMNAS) });
  fs.writeFileSync(path.join(dir, `levantamiento_predios_shp_${sello}.zip`), X.zip(archivos));

  console.log(`\n  Listo: ${levantados} predios levantados, ${datos.registros.length} registros en el historial.`);
  console.log(`  Archivos en: ${dir}`);
  for (const f of fs.readdirSync(dir)) console.log('    ' + f);
  console.log('\n  Las fotos están en la carpeta «Levantamiento de predios - fotos» de Google Drive');
  console.log('  (la columna fotos_url tiene el enlace de cada una).\n');
  return dir;
}

(async () => {
  try {
    const archivo = process.argv[2];
    const datos = archivo ? JSON.parse(fs.readFileSync(archivo, 'utf8')) : await descargar();
    if (!Array.isArray(datos.registros)) throw new Error('El archivo no parece un respaldo del levantamiento.');
    escribir(datos, procesar(datos));
  } catch (e) {
    console.error('\n  ERROR: ' + e.message + '\n');
    process.exit(1);
  }
})();
