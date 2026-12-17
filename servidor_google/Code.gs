/**
 * Levantamiento de predios · servidor en Google Sheets + Apps Script.
 *
 * Todas las llamadas son POST con JSON en texto plano: { accion, token, ... }.
 * La respuesta siempre es JSON: { ok: true, ... } o { ok: false, error, codigo }.
 *
 * Hojas:
 *   envios        una fila por cada envío o borrado, en orden (nunca se sobrescribe: es la auditoría).
 *                 La última columna (registro_json) es la que lee la app; las demás son para leer a simple vista.
 *   encuestadores id, nombre, activo, creado.
 * Fotos: carpeta "Levantamiento de predios - fotos" en el Drive de quien publica el script.
 */

// ====== CONFIGURACIÓN (cambiar antes de publicar si se desea) ======
const CLAVE_ADMIN = 'CAMBIA_ESTA_CLAVE';         // clave del panel del administrador (no se publica en la app)
const CARPETA_FOTOS = 'Levantamiento de predios - fotos';
const ZONA_HORARIA = 'America/Guayaquil';
// ===================================================================

const HOJA_ENVIOS = 'envios';
const HOJA_ENC = 'encuestadores';
const COLS_ENVIOS = ['seq', 'accion', 'recibido', 'gid', 'clave_cat', 'estado', 'uso_suelo', 'tipo_equip', 'uso_otro',
  'observ', 'encuestador', 'n_fotos', 'gps_lat', 'gps_lon', 'gps_prec', 'id_lote', 'uuid', 'registro_json'];
const COLS_ENC = ['id', 'nombre', 'activo', 'creado'];

// Debe coincidir con app/catalogo.js (ids y nombres). La versión se guarda en cada envío.
const CATALOGO = {
  estado: { vacio: 'Vacío', construido: 'Construido', en_construccion: 'En construcción', fraccionado: 'Fraccionado', inaccesible: 'Predio inaccesible' },
  uso: {
    residencial: 'Residencial', comercio_servicios: 'Comercio y Servicios', mixto: 'Mixto', mixto_res_agricola: 'Mixto Residencial – Agrícola', mixto_res_comercio: 'Mixto Residencial – Comercio', agropecuario: 'Agropecuario',
    equipamiento: 'Equipamiento', otro: 'Otro', sin_uso: 'Sin uso evidente', no_aplica: 'No aplica', sin_verificar: 'Sin verificar (inaccesible)',
  },
  tipo_equip: {
    educativo: 'Educativo', salud: 'Salud', recreativo_deportivo: 'Recreativo / Deportivo', cultura_religioso: 'Cultura / Religioso',
    administrativo: 'Administrativo Gubernamental', seguridad_emergencia: 'Seguridad y Emergencia', comercial_transporte: 'Comercial y Transporte',
  },
  observMax: 500,
};

// ---------------------------------------------------------------- entrada
function doPost(e) {
  const lock = LockService.getScriptLock();
  let conLock = false;
  try {
    const b = JSON.parse(e.postData.contents);
    switch (b.accion) {
      case 'entrar':
        lock.waitLock(25000); conLock = true;
        return salida(entrar(b));
      case 'admin_entrar':
        return salida(adminEntrar(b));
    }
    const yo = autenticar(b.token);
    if (!yo) return salida({ ok: false, codigo: 'auth', error: 'Vuelve a entrar con tu nombre.' });
    marcarVisto(yo);
    switch (b.accion) {
      case 'cambios': return salida(cambios(b, yo));
      case 'foto': return salida(foto(b, yo));
      case 'guardar':
        if (yo.rol !== 'encuestador') return error('prohibido', 'Esta acción requiere ingresar como encuestador.');
        lock.waitLock(25000); conLock = true;
        return salida(guardar(b, yo));
    }
    if (yo.rol !== 'admin') return error('prohibido', 'Solo el administrador.');
    switch (b.accion) {
      case 'borrar': lock.waitLock(25000); conLock = true; return salida(borrar(b, yo));
      case 'encuestador': lock.waitLock(25000); conLock = true; return salida(editarEncuestador(b));
      case 'historial': return salida(historial());
      case 'info': return salida(info());
      case 'reiniciar':
        if (b.confirmar !== 'REINICIAR') return error('invalido', 'Falta la confirmación.');
        lock.waitLock(25000); conLock = true;
        return salida(reiniciar());
    }
    return error('invalido', 'Acción no válida.');
  } catch (err) {
    // "ocupado": otro envío tenía el turno demasiado tiempo; el celular reintenta solo
    const msg = String(err && err.message || err);
    return salida({ ok: false, codigo: /lock|Lock|bloqueo|too many|demasiad/i.test(msg) ? 'ocupado' : 'error', error: msg });
  } finally {
    if (conLock) try { lock.releaseLock(); } catch (x) { /* nada */ }
  }
}

function doGet() {
  return salida({ ok: true, servicio: 'Levantamiento de predios', hora: new Date().toISOString() });
}

/** Ejecútela una vez desde el editor: crea las hojas y la carpeta de fotos, y pide los permisos. */
function autorizar() {
  hojaEnvios(); hojaEncuestadores(); carpeta(); secreto(); version();
  Logger.log('Listo. Hoja: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl() + ' · Fotos: ' + carpeta().getUrl());
}

// ---------------------------------------------------------------- utilidades
function salida(obj) {
  if (obj.ok === undefined) obj.ok = true;
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function error(codigo, texto) { return salida({ ok: false, codigo: codigo, error: texto }); }
function falla(codigo, texto) { return { ok: false, codigo: codigo, error: texto }; }
const props = () => PropertiesService.getScriptProperties();
function secreto() {
  let s = props().getProperty('secreto');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props().setProperty('secreto', s); }
  return s;
}
function version() {
  let v = props().getProperty('version');
  if (!v) { v = Utilities.getUuid().slice(0, 8); props().setProperty('version', v); }
  return v;
}
function firma(texto) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, secreto())).replace(/=+$/, '').slice(0, 32);
}
const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const fechaLocal = (iso) => (iso ? Utilities.formatDate(new Date(iso), ZONA_HORARIA, 'yyyy-MM-dd HH:mm:ss') : '');
function num(v, min, max) { return typeof v === 'number' && isFinite(v) && v >= min && v <= max ? v : null; }
function fechaIso(v) { const t = typeof v === 'string' ? Date.parse(v) : NaN; return isNaN(t) ? null : new Date(t).toISOString(); }
function texto(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }

function hoja(nombre, cols) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nombre);
  if (!sh) {
    sh = ss.insertSheet(nombre);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 20000, cols.length).setNumberFormat('@'); // todo como texto: Sheets no convierte fechas ni números
  }
  return sh;
}
const hojaEnvios = () => hoja(HOJA_ENVIOS, COLS_ENVIOS);
const hojaEncuestadores = () => hoja(HOJA_ENC, COLS_ENC);

function carpeta() {
  const id = props().getProperty('carpetaFotos');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* la borraron: se crea otra */ } }
  const dir = DriveApp.createFolder(CARPETA_FOTOS);
  props().setProperty('carpetaFotos', dir.getId());
  return dir;
}

// ---------------------------------------------------------------- encuestadores y sesiones
function leerEncuestadores() {
  const sh = hojaEncuestadores();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 4).getValues().map((f, i) => ({ id: String(f[0]), nombre: String(f[1]), activo: String(f[2]) !== 'NO', creado: String(f[3]), fila: i + 2 }));
}
const listaPublica = (encs) => encs.map((e) => ({ id: e.id, nombre: e.nombre, activo: e.activo }));

function limpiarNombre(t) { return String(t || '').normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 80); }
function errorNombre(nombre) {
  if (!/^[A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ' -]*$/.test(nombre)) return 'Ingrese solo letras (sin números ni signos).';
  if (nombre.split(' ').filter((p) => p.replace(/[-']/g, '').length >= 2).length < 2) return 'Ingrese al menos un nombre y un apellido.';
  return '';
}

function entrar(b) {
  const nombre = limpiarNombre(b.nombre);
  const err = errorNombre(nombre);
  if (err) return falla('invalido', err);
  const encs = leerEncuestadores();
  let e = encs.find((x) => sinTildes(x.nombre) === sinTildes(nombre));
  if (e && !e.activo) return falla('prohibido', 'Este encuestador fue desactivado. Comuníquese con el responsable.');
  if (!e) {
    e = { id: 'e' + Utilities.getUuid().replace(/-/g, '').slice(0, 6), nombre: nombre, activo: true, creado: new Date().toISOString() };
    hojaEncuestadores().appendRow([e.id, e.nombre, 'SI', e.creado]);
  }
  return { rol: 'encuestador', eid: e.id, nombre: e.nombre, token: e.id + '.' + firma('enc:' + e.id) };
}

function adminEntrar(b) {
  const cache = CacheService.getScriptCache();
  const fallos = Number(cache.get('fallos_admin') || 0);
  if (fallos >= 8) return falla('ocupado', 'Demasiados intentos. Espere un minuto.');
  if (String(b.clave || '').trim() !== CLAVE_ADMIN) {
    cache.put('fallos_admin', String(fallos + 1), 60);
    return falla('auth', 'La clave no es correcta.');
  }
  return { rol: 'admin', nombre: 'Administrador', token: 'admin.' + firma('admin') };
}

// token = "<eid>.<firma>" o "admin.<firma>". Un encuestador desactivado deja de poder entrar.
function autenticar(token) {
  const t = String(token || '');
  const p = t.indexOf('.');
  if (p < 1) return null;
  const quien = t.slice(0, p), f = t.slice(p + 1);
  if (quien === 'admin') return f === firma('admin') ? { rol: 'admin', nombre: 'Administrador' } : null;
  if (f !== firma('enc:' + quien)) return null;
  const e = leerEncuestadores().find((x) => x.id === quien);
  return e && e.activo ? { rol: 'encuestador', eid: e.id, nombre: e.nombre } : null;
}

// Presencia: quién dio señales de vida en el último minuto (para el panel).
function marcarVisto(yo) { if (yo.rol === 'encuestador') CacheService.getScriptCache().put('v_' + yo.eid, '1', 60); }
function conectados(encs) {
  const vistos = CacheService.getScriptCache().getAll(encs.map((e) => 'v_' + e.id));
  return encs.filter((e) => vistos['v_' + e.id]).map((e) => e.id);
}

// ---------------------------------------------------------------- lectura del registro
// Cada fila de "envios" es un registro; seq = número de fila - 1.
function leerRegistros(desde) {
  const sh = hojaEnvios();
  const total = sh.getLastRow() - 1;
  if (total <= desde) return { total: total, registros: [] };
  const col = COLS_ENVIOS.length;
  const vals = sh.getRange(desde + 2, col, total - desde, 1).getValues();
  const registros = [];
  vals.forEach((v, i) => { try { const r = JSON.parse(v[0]); r.seq = desde + i + 1; registros.push(r); } catch (e) { /* fila dañada */ } });
  return { total: total, registros: registros };
}
// Estado actual: la última respuesta vigente de cada lote.
function estadoActual() {
  const { total, registros } = leerRegistros(0);
  const vigentes = {};
  const uuids = {};
  let envios = 0;
  for (const r of registros) {
    if (r.t === 'borrado') delete vigentes[r.id];
    else { vigentes[r.id] = r; envios++; if (r.uuid) uuids[r.uuid] = true; }
  }
  return { total: total, vigentes: vigentes, uuids: uuids, envios: envios };
}

function cambios(b, yo) {
  const encs = leerEncuestadores();
  const base = { version: version(), encuestadores: listaPublica(encs) };
  if (yo.rol === 'admin') base.conectados = conectados(encs);
  const desde = Number(b.desde);
  const sh = hojaEnvios();
  const total = sh.getLastRow() - 1;
  if (b.version !== base.version || !(desde >= 0) || desde > total || Math.floor(desde) !== desde) {
    const est = estadoActual();
    return Object.assign(base, { completo: true, seq: est.total, respuestas: Object.keys(est.vigentes).map((k) => est.vigentes[k]) });
  }
  const { registros } = leerRegistros(desde);
  return Object.assign(base, { seq: total, cambios: registros });
}

// ---------------------------------------------------------------- fotos
function duenoDistinto(vigente, yo) {
  if (!vigente || !vigente.eid || vigente.eid === yo.eid) return '';
  return 'Este predio ya lo levantó ' + vigente.encuestador + '. Solo esa persona puede corregirlo.';
}

function foto(b, yo) {
  if (yo.rol !== 'encuestador') return falla('prohibido', 'Esta acción requiere ingresar como encuestador.');
  const id = Number(b.id);
  const gid = Number(b.gid) || id;
  const uuid = String(b.uuid || '').replace(/[^\w-]/g, '').slice(0, 64);
  const n = Number(b.n);
  if (!(id > 0) || uuid.length < 8 || !(n >= 1 && n <= 10) || typeof b.datos !== 'string') return falla('invalido', 'Datos de la fotografía incompletos.');
  const ajeno = duenoDistinto(estadoActual().vigentes[id], yo);
  if (ajeno) return falla('prohibido', ajeno);
  const hora = Date.parse(b.hora || '') || Date.now();
  const sello = Utilities.formatDate(new Date(hora), ZONA_HORARIA, 'yyyyMMdd-HHmmss');
  const archivo = gid + '_' + sello + '_' + uuid.replace(/-/g, '').slice(0, 6) + '_' + n + '.jpg';
  // ¿Ya se subió? Primero la caché (Drive tarda unos segundos en encontrar un archivo recién creado por su nombre),
  // y si no, la búsqueda en la carpeta. Así un reintento del celular no duplica la foto.
  const cache = CacheService.getScriptCache();
  const yaSubida = cache.get('f_' + archivo);
  if (yaSubida) return { archivo: archivo, driveId: yaSubida, repetida: true };
  const dir = carpeta();
  const existentes = dir.getFilesByName(archivo);
  if (existentes.hasNext()) return { archivo: archivo, driveId: existentes.next().getId(), repetida: true };
  if (b.datos.length > 12 * 1024 * 1024) return falla('invalido', 'La fotografía es demasiado grande.');
  const bytes = Utilities.base64Decode(b.datos);
  if (bytes.length < 1000 || (bytes[0] & 0xff) !== 0xff || (bytes[1] & 0xff) !== 0xd8) return falla('invalido', 'El archivo no es una fotografía JPEG.');
  const f = dir.createFile(Utilities.newBlob(bytes, 'image/jpeg', archivo));
  cache.put('f_' + archivo, f.getId(), 21600); // 6 h, lo máximo que permite la caché
  return { archivo: archivo, driveId: f.getId() };
}

// ---------------------------------------------------------------- guardar una respuesta
function validar(c) {
  const id = Number(c.id);
  if (!(id > 0)) return { error: 'Ese lote no existe en la capa.' };
  if (!CATALOGO.estado[c.estado]) return { error: 'Falta el estado del lote.' };
  // Predio inaccesible: no se pregunta el uso del suelo; queda «Sin verificar».
  if (c.estado === 'inaccesible') c = Object.assign({}, c, { uso: 'sin_verificar', tipo_equip: '', uso_otro: '' });
  else if (c.uso === 'sin_verificar') return { error: 'Falta el uso del suelo.' };
  if (!CATALOGO.uso[c.uso]) return { error: 'Falta el uso del suelo.' };
  let tipoEquip = '';
  if (c.uso === 'equipamiento') {
    if (!CATALOGO.tipo_equip[c.tipo_equip]) return { error: 'Falta el tipo de equipamiento.' };
    tipoEquip = c.tipo_equip;
  }
  let usoOtro = '';
  if (c.uso === 'otro') {
    usoOtro = String(c.uso_otro || '').trim().slice(0, 120);
    if (!usoOtro) return { error: 'Escribe cuál es el otro uso.' };
  }
  const prec = num(c.precision, 0, 100000);
  const alt = num(c.alt, -500, 9000);
  const fotos = (Array.isArray(c.fotos) ? c.fotos : []).slice(0, 10)
    .filter((f) => f && typeof f.archivo === 'string' && /^[\w.-]+\.jpg$/.test(f.archivo) && typeof f.driveId === 'string' && /^[\w-]{10,}$/.test(f.driveId))
    .map((f) => ({ archivo: f.archivo, driveId: f.driveId, hora: fechaIso(f.hora), lat: num(f.lat, -90, 90), lon: num(f.lon, -180, 180), precision: num(f.precision, 0, 100000) }));
  return {
    valor: {
      id: id,
      gids: (Array.isArray(c.gids) ? c.gids : [id]).map(Number).filter((g) => g > 0).slice(0, 20),
      clave: texto(c.clave, 40),
      estado: c.estado, uso: c.uso, tipo_equip: tipoEquip, uso_otro: usoOtro,
      observ: texto(c.observ, CATALOGO.observMax).replace(/\s*\n\s*/g, ' / '),
      inicio: fechaIso(c.inicio), fin: fechaIso(c.fin),
      device: texto(c.device, 40) || null, navegador: texto(c.navegador, 80) || null,
      lat: num(c.lat, -90, 90), lon: num(c.lon, -180, 180),
      alt: alt === null ? null : Math.round(alt * 10) / 10,
      precision: prec === null ? null : Math.round(prec * 10) / 10,
      gps_hora: fechaIso(c.gps_hora),
      uuid: texto(c.uuid, 64) || null,
      version: texto(c.version, 40) || '',
      fotos: fotos,
    },
  };
}

function guardar(b, yo) {
  const v = validar(b);
  if (v.error) return falla('invalido', v.error);
  const r = v.valor;
  const est = estadoActual();
  if (r.uuid && est.uuids[r.uuid]) return { repetida: true, respuesta: est.vigentes[r.id] || null };
  const previa = est.vigentes[r.id];
  const ajeno = duenoDistinto(previa, yo);
  if (ajeno) return falla('prohibido', ajeno);
  // Al corregir sin fotos nuevas se conservan las anteriores; las nuevas se suman.
  const previas = (previa && previa.fotos) || [];
  r.fotos = previas.concat(r.fotos.filter((f) => !previas.some((p) => p.archivo === f.archivo))).slice(0, 20);
  const registro = Object.assign({ t: 'respuesta' }, r, { eid: yo.eid, encuestador: yo.nombre, recibido: new Date().toISOString(), n: est.envios + 1 });
  anotar(registro, est.total + 1);
  registro.seq = est.total + 1;
  return { respuesta: registro };
}

function anotar(r, seq) {
  const fila = r.t === 'borrado'
    ? [seq, 'borrado', fechaLocal(r.recibido), '', '', '', '', '', '', '', r.por || '', '', '', '', '', r.id, '', JSON.stringify(r)]
    : [seq, 'envío', fechaLocal(r.recibido), (r.gids || []).join(' '), r.clave || '', CATALOGO.estado[r.estado] || r.estado,
      CATALOGO.uso[r.uso] || r.uso, CATALOGO.tipo_equip[r.tipo_equip] || '', r.uso_otro || '', r.observ || '', r.encuestador,
      (r.fotos || []).length, r.lat === null ? '' : r.lat, r.lon === null ? '' : r.lon, r.precision === null ? '' : r.precision,
      r.id, r.uuid || '', JSON.stringify(r)];
  hojaEnvios().appendRow(fila.map((x) => (x === null || x === undefined ? '' : String(x))));
}

// ---------------------------------------------------------------- administración
function borrar(b) {
  const id = Number(b.id);
  const est = estadoActual();
  if (!est.vigentes[id]) return falla('invalido', 'Ese predio no tiene registro.');
  const r = { t: 'borrado', id: id, recibido: new Date().toISOString(), por: 'Administrador' };
  anotar(r, est.total + 1);
  return { borrado: id };
}

function editarEncuestador(b) {
  const encs = leerEncuestadores();
  const e = encs.find((x) => x.id === String(b.eid));
  if (!e) return falla('invalido', 'No existe.');
  const sh = hojaEncuestadores();
  if (typeof b.nombre === 'string') {
    const nombre = limpiarNombre(b.nombre);
    const err = errorNombre(nombre);
    if (err) return falla('invalido', err);
    if (encs.some((x) => x !== e && sinTildes(x.nombre) === sinTildes(nombre))) return falla('invalido', 'Ese nombre ya está en la lista.');
    sh.getRange(e.fila, 2).setValue(nombre);
  }
  if (typeof b.activo === 'boolean') sh.getRange(e.fila, 3).setValue(b.activo ? 'SI' : 'NO');
  return { encuestadores: listaPublica(leerEncuestadores()) };
}

// Todo el registro (para la herramienta de exportación de la PC).
function historial() {
  return { version: version(), registros: leerRegistros(0).registros, encuestadores: listaPublica(leerEncuestadores()) };
}

function info() {
  return { hoja: SpreadsheetApp.getActiveSpreadsheet().getUrl(), fotos: carpeta().getUrl() };
}

// Deja el sistema en cero: las hojas actuales se renombran (no se borran) y se crean nuevas.
function reiniciar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sello = Utilities.formatDate(new Date(), ZONA_HORARIA, 'yyyy-MM-dd HH.mm.ss');
  for (const nombre of [HOJA_ENVIOS, HOJA_ENC]) {
    const sh = ss.getSheetByName(nombre);
    if (sh) sh.setName(nombre + ' (archivo ' + sello + ')');
  }
  hojaEnvios(); hojaEncuestadores();
  props().setProperty('version', Utilities.getUuid().slice(0, 8));
  return { reiniciado: true, archivo: sello };
}
