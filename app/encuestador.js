'use strict';
// Página del encuestador: elegir nombre, mapa con GPS, toque sobre el lote y formulario.
// Si no hay señal, los envíos quedan en el teléfono y salen solos cuando vuelve.
(function () {
  Sesion.usar('encuestador');
  let yo = null;        // { rol, nombre, eid }
  let enLinea = null; // null = todavía no hubo respuesta del servidor
  let loteAbierto = null;
  let inicioFormulario = null; // hora en que se abrió el formulario (auditoría: "inicio")
  let iniciado = false;
  const gps = { pos: null, precision: null, alt: null, hora: null, marcador: null, circulo: null, siguiendo: false, primera: true };

  const guardarLocal = (k, v) => { try { localStorage.setItem(k, v); } catch { /* almacenamiento bloqueado */ } };
  const leerLocal = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

  // Identificador del celular (auditoría: "device_id"). Se crea una vez y queda en el navegador.
  let dispositivo = leerLocal('predios.dispositivo');
  if (!dispositivo) {
    dispositivo = 'cel-' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
    guardarLocal('predios.dispositivo', dispositivo);
  }

  // ------------------------------------------------------------ fotos guardadas en el teléfono (IndexedDB)
  // Las fotos esperan aquí hasta que se suben; así no se pierden si no hay señal o se cierra la página.
  let bdPromesa = null;
  function bd() {
    if (!bdPromesa) {
      bdPromesa = new Promise((ok, mal) => {
        const pet = indexedDB.open('predios', 1);
        pet.onupgradeneeded = () => pet.result.createObjectStore('fotos');
        pet.onsuccess = () => ok(pet.result);
        pet.onerror = () => mal(pet.error);
      });
    }
    return bdPromesa;
  }
  async function bdHacer(modo, fn) {
    const db = await bd();
    return new Promise((ok, mal) => {
      const tx = db.transaction('fotos', modo);
      const pet = fn(tx.objectStore('fotos'));
      tx.oncomplete = () => ok(pet && pet.result);
      tx.onerror = () => mal(tx.error);
      tx.onabort = () => mal(tx.error);
    });
  }
  const fotoGuardar = (clave, blob) => bdHacer('readwrite', (s) => s.put(blob, clave));
  const fotoLeer = (clave) => bdHacer('readonly', (s) => s.get(clave));
  const fotoBorrar = (clave) => bdHacer('readwrite', (s) => s.delete(clave));

  // Reduce la foto a 1600 px de lado mayor y la guarda como JPEG (~200-400 KB) para que suba rápido con datos móviles.
  async function comprimir(archivo) {
    const LADO = 1600;
    let img;
    try { img = await createImageBitmap(archivo, { imageOrientation: 'from-image' }); } catch {
      img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = URL.createObjectURL(archivo); });
    }
    const escala = Math.min(1, LADO / Math.max(img.width, img.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(img.width * escala);
    lienzo.height = Math.round(img.height * escala);
    lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
    if (img.close) img.close();
    return new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', 0.8));
  }

  // ------------------------------------------------------------ cola local de envíos
  const CLAVE_COLA = 'predios.pendientes';
  let cola = [];
  try { cola = JSON.parse(leerLocal(CLAVE_COLA) || '[]'); } catch { cola = []; }
  const guardarCola = () => guardarLocal(CLAVE_COLA, JSON.stringify(cola));
  App.superponerPendientes = () => {
    for (const p of cola) App.respuestas.set(p.id, { ...p, eid: yo ? yo.eid : '', encuestador: yo ? yo.nombre : '', recibido: p.fin, pendiente: true });
  };

  const aBase64 = (blob) => new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).split(',')[1]);
    lector.onerror = () => mal(lector.error);
    lector.readAsDataURL(blob);
  });

  // Sube las fotos de un envío que aún no estén en el servidor. Si falla la red, lanza el error (se reintenta luego).
  async function subirFotos(p) {
    for (const f of p.fotos || []) {
      if (f.archivo || f.perdida) continue;
      let blob = null;
      try { blob = await fotoLeer(`${p.uuid}_${f.n}`); } catch { /* sin almacenamiento */ }
      if (!blob) { f.perdida = true; guardarCola(); continue; }
      const datos = await aBase64(blob);
      let d;
      try {
        d = await api('foto', { id: p.id, gid: (p.gids || [p.id])[0], uuid: p.uuid, n: f.n, hora: f.hora || '', datos });
      } catch (e) {
        if (e.estado === 400) { f.perdida = true; guardarCola(); continue; } // el servidor la rechazó: no se reintenta
        throw e; // sin señal (se reintenta), sesión vencida o predio ajeno
      }
      f.archivo = d.archivo;
      f.driveId = d.driveId;
      guardarCola();
    }
  }
  const fotosPendientes = () => cola.reduce((s, p) => s + (p.fotos || []).filter((f) => !f.archivo && !f.perdida).length, 0);

  let enviando = false;
  async function enviarCola() {
    if (enviando || !cola.length || !yo) return;
    enviando = true;
    try {
      while (cola.length) {
        const p = cola[0];
        try {
          await subirFotos(p);
          const cuerpo = { ...p, fotos: (p.fotos || []).filter((f) => f.archivo).map(({ archivo, driveId, hora, lat, lon, precision }) => ({ archivo, driveId, hora, lat, lon, precision })) };
          const d = await api('guardar', cuerpo);
          cola.shift();
          guardarCola();
          for (const f of p.fotos || []) fotoBorrar(`${p.uuid}_${f.n}`).catch(() => {});
          if (d.respuesta) App.respuestas.set(d.respuesta.id, d.respuesta);
          App.superponerPendientes();
          repintar(p.id);
        } catch (e) {
          if (e.estado === 401) { pedirAcceso(); break; }
          if (e.estado === 400 || e.estado === 403 || e.estado === 404) { // rechazada: no tiene sentido reintentar
            cola.shift();
            guardarCola();
            aviso(e.message, 'mal');
            recargarRespuestas().catch(() => {});
            continue;
          }
          break; // sin señal: se reintenta después
        }
      }
    } finally {
      enviando = false;
      pintarCabecera();
    }
  }
  setInterval(enviarCola, 15000);
  window.addEventListener('online', enviarCola);

  // ------------------------------------------------------------ cabecera y leyenda
  function pintarCabecera() {
    const hechos = App.respuestas.size;
    const total = App.lotes.size;
    const pct = total ? (hechos / total) * 100 : 0;
    $('#barra-avance').style.width = pct + '%';
    $('.progreso').setAttribute('aria-valuenow', Math.round(pct));
    let mios = 0;
    if (yo) for (const r of App.respuestas.values()) if (r.eid === yo.eid) mios++;
    $('#mi-nombre').textContent = yo ? yo.nombre : '';
    $('#mi-avatar').textContent = yo ? iniciales(yo.nombre) : '';
    $('#resumen').textContent = total ? `Mis registros: ${miles(mios)} · Total: ${miles(hechos)} de ${miles(total)}` : 'Cargando…';
    const c = $('#conexion');
    const nf = fotosPendientes();
    c.classList.toggle('viva', !!enLinea && !cola.length);
    c.classList.toggle('pendiente', cola.length > 0);
    c.classList.toggle('caida', enLinea === false && !cola.length);
    $('span', c).textContent = cola.length ? `${cola.length} por enviar` : enLinea ? 'En vivo' : enLinea === null ? 'Conectando…' : 'Sin señal';
    c.title = cola.length ? `${cola.length} predio(s) y ${nf} foto(s) pendientes de envío. Pulse para reintentar.` : 'Estado de los envíos';
    // menú lateral
    let misFotos = 0;
    if (yo) for (const r of App.respuestas.values()) if (r.eid === yo.eid) misFotos += (r.fotos || []).length;
    $('#st-mios').textContent = miles(mios);
    $('#st-fotos').textContent = miles(misFotos);
    $('#st-pend').textContent = miles(cola.length);
    $('#menu-nombre').textContent = yo ? yo.nombre : '';
    $('#menu-avatar').textContent = yo ? iniciales(yo.nombre) : '';
    pintarLeyenda();
  }
  function pintarLeyenda() {
    const c = conteos(App.modo);
    const ops = CATALOGO[App.modo].opciones;
    const filas = ops.map((o) => `<li><i class="muestra" style="background:${o.color}"></i>${esc(o.nombre)}<b>${miles(c[o.id])}</b></li>`);
    filas.push(`<li><i class="muestra vacia"></i>Sin levantar<b>${miles(App.lotes.size - App.respuestas.size)}</b></li>`);
    filas.push('<li><i class="muestra" style="background:#2a78d6;opacity:.45"></i>Color atenuado: otro encuestador</li>');
    if (App.capaVias) filas.push('<li><i class="muestra via"></i>Vías a recorrer</li>');
    $('#lista-leyenda').innerHTML = filas.join('');
    $('#mini-leyenda').innerHTML = ops.slice(0, 4).map((o) => `<i style="background:${o.color}"></i>`).join('');
    for (const b of document.querySelectorAll('.segmentos button')) b.setAttribute('aria-pressed', String(b.dataset.modo === App.modo));
    $('#txt-modo').textContent = App.modo === 'estado' ? 'Estado' : 'Uso del suelo';
  }
  App.alCambiar = () => {
    pintarCabecera();
    if (loteAbierto != null) pintarNotaPrevia(loteAbierto);
  };

  $('#btn-leyenda').addEventListener('click', () => {
    const p = $('#panel-leyenda');
    p.hidden = !p.hidden;
    $('#btn-leyenda').setAttribute('aria-expanded', String(!p.hidden));
  });
  for (const b of document.querySelectorAll('.segmentos button')) {
    b.addEventListener('click', () => { App.modo = b.dataset.modo; repintarTodo(); pintarLeyenda(); });
  }
  $('#solo-mios').addEventListener('change', (e) => { App.soloMios = e.target.checked; repintarTodo(); });

  // menú lateral (se abre tocando la inicial)
  function abrirMenu(abrir) {
    $('#menu').hidden = !abrir;
    $('#velo').hidden = !abrir;
    $('#btn-menu').setAttribute('aria-expanded', String(abrir));
  }
  $('#btn-menu').addEventListener('click', () => abrirMenu(true));
  $('#velo').addEventListener('click', () => abrirMenu(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') abrirMenu(false); });
  $('#version-app').textContent = 'Formulario ' + CATALOGO.version;
  // si en este navegador también está abierta la sesión del administrador, se ofrece volver al panel
  try { $('#btn-panel').hidden = !localStorage.getItem('predios.sesion.admin'); } catch { /* sin almacenamiento */ }

  // píldora de envío: tocarla reintenta enseguida
  $('#conexion').addEventListener('click', async () => {
    if (cola.length) { aviso('Reintentando el envío…'); await enviarCola(); }
    if (vivo) vivo.consultar();
    aviso(cola.length ? `Registros pendientes de envío: ${cola.length}. Se enviarán automáticamente al recuperar la conexión.` : enLinea ? 'Todos los registros fueron enviados.' : 'Sin conexión con el servidor.');
  });

  $('#btn-salir').addEventListener('click', async () => {
    if (cola.length) { aviso('Hay registros pendientes de envío. Espere a tener conexión antes de cambiar de encuestador.', 'mal'); return; }
    Sesion.borrar();
    location.reload();
  });

  // ------------------------------------------------------------ búsqueda por clave
  function abrirBuscador() {
    cerrarLote();
    $('#buscador').hidden = false;
    $('#buscar-texto').value = '';
    $('#buscar-resultados').innerHTML = '';
    $('#buscar-texto').focus();
  }
  const cerrarBuscador = () => { $('#buscador').hidden = true; };
  $('#btn-buscar').addEventListener('click', () => ($('#buscador').hidden ? abrirBuscador() : cerrarBuscador()));
  $('#buscar-cerrar').addEventListener('click', cerrarBuscador);
  $('#buscar-texto').addEventListener('input', () => {
    const q = $('#buscar-texto').value;
    const ids = buscarLotes(q);
    $('#buscar-resultados').innerHTML = q.replace(/\s/g, '').length < 3
      ? '<li class="vacio">Ingrese al menos 3 dígitos.</li>'
      : ids.length
        ? ids.map((id) => {
          const p = App.lotes.get(id).feature.properties;
          const r = App.respuestas.get(id);
          return `<li><button type="button" data-id="${id}">${esc(claveLegible(p.claves[0]))}<small>${r ? 'Levantado' : esc(p.zona || '')}</small></button></li>`;
        }).join('')
        : '<li class="vacio">Ningún predio con esa clave.</li>';
  });
  $('#buscar-resultados').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]');
    if (!b) return;
    const id = Number(b.dataset.id);
    cerrarBuscador();
    gps.siguiendo = false;
    pintarBotonGps();
    irALote(id);
    abrirLote(id);
  });

  // ------------------------------------------------------------ formulario
  function construirOpciones(pregunta, conColor) {
    $('#op-' + pregunta).innerHTML = CATALOGO[pregunta].opciones.filter((o) => !o.oculta).map((o) => `
      <label class="opcion${o.abre || o.ancha ? ' ancha' : ''}${o.nota ? ' con-nota' : ''}">
        <input type="radio" name="${pregunta}" value="${o.id}">
        <span>${conColor ? `<i class="muestra" style="background:${o.color}"></i>` : ''}${o.nota ? `<em>${esc(o.nombre)}<small>${esc(o.nota)}</small></em>` : esc(o.nombre)}</span>
      </label>`).join('');
  }
  construirOpciones('estado', true);
  construirOpciones('uso', true);
  construirOpciones('tipo_equip', false);

  const formulario = $('#formulario');
  const elegido = (pregunta) => { const e = formulario.querySelector(`input[name="${pregunta}"]:checked`); return e ? e.value : null; };
  const opcionUso = () => CATALOGO.uso.opciones.find((o) => o.id === elegido('uso'));
  const esInaccesible = () => elegido('estado') === 'inaccesible';
  function revisarFormulario() {
    const inacc = esInaccesible();
    $('#preg-uso').hidden = inacc;
    const uso = inacc ? CATALOGO.uso.opciones.find((o) => o.id === 'sin_verificar') : opcionUso();
    const pideEquip = !!(uso && uso.abre === 'tipo_equip');
    const pideTexto = !!(uso && uso.pideTexto);
    $('#bloque-equip').hidden = !pideEquip;
    $('#uso-otro').hidden = !pideTexto;
    const falta = [];
    if (!elegido('estado')) falta.push('estado del lote');
    if (!uso || (!inacc && uso.oculta)) falta.push('uso del suelo');
    if (pideEquip && !elegido('tipo_equip')) falta.push('tipo de equipamiento');
    if (pideTexto && !$('#uso-otro').value.trim()) falta.push('cuál otro uso');
    $('#falta').textContent = bloqueado ? 'Solo lectura: registrado por otro encuestador' : falta.length ? 'Pendiente: ' + falta.join(', ') : 'Formulario completo';
    $('#falta').classList.toggle('listo', !bloqueado && !falta.length);
    $('#btn-guardar').disabled = bloqueado || falta.length > 0;
    const marcar = (el, si) => el.classList.toggle('respondida', !!si);
    marcar($('#op-estado').closest('.pregunta'), elegido('estado'));
    marcar($('#op-uso').closest('.pregunta'), uso && (!pideEquip || elegido('tipo_equip')) && (!pideTexto || $('#uso-otro').value.trim()));
    marcar($('#preg-observ'), $('#observ').value.trim());
    marcar($('#preg-fotos'), fotosNuevas.some((f) => f.blob) || !$('#fotos-previas').hidden);
    const n = $('#observ').value.length;
    $('#observ-contador').textContent = n ? `${n} / ${CATALOGO.observaciones.max}` : '';
  }
  formulario.addEventListener('change', (e) => {
    revisarFormulario();
    const cuerpo = $('.hoja-cuerpo');
    if (e.target.name === 'uso') {
      const uso = opcionUso();
      if (uso && uso.pideTexto) { $('#uso-otro').focus({ preventScroll: true }); $('#uso-otro').scrollIntoView({ block: 'nearest' }); }
      if (uso && uso.abre) $('#bloque-equip').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (e.target.name === 'estado' && e.target.value === 'inaccesible') $('#preg-observ').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (e.target.name === 'tipo_equip') cuerpo.scrollBy({ top: 80, behavior: 'smooth' });
  });
  formulario.addEventListener('input', revisarFormulario);

  // Un predio levantado por otra persona se ve, pero no se puede corregir (solo lo corrige quien lo levantó).
  const esAjeno = (id) => { const r = App.respuestas.get(id); return !!(r && !r.pendiente && r.eid && yo && r.eid !== yo.eid); };
  let bloqueado = false;
  function pintarNotaPrevia(id) {
    const r = App.respuestas.get(id);
    const el = $('#hoja-previa');
    el.hidden = !r;
    bloqueado = esAjeno(id);
    for (const campo of formulario.querySelectorAll('input, textarea')) campo.disabled = bloqueado;
    $('#btn-foto').hidden = bloqueado;
    if (bloqueado) { soltarFotos(); $('#fotos-previas').hidden = true; }
    $('#btn-guardar').textContent = bloqueado ? 'Solo lectura' : r && !r.pendiente ? 'Guardar cambios' : 'Guardar';
    const chip = $('#hoja-chip');
    chip.className = 'estado-chip' + (!r ? '' : r.pendiente ? ' pendiente' : bloqueado ? ' ajeno' : ' mio');
    chip.textContent = !r ? 'Sin levantar' : r.pendiente ? 'Pendiente de envío' : bloqueado ? 'Registrado por otro encuestador' : 'Registrado por usted';
    el.classList.toggle('ajena', bloqueado);
    revisarFormulario();
    if (!r) return;
    el.textContent = r.pendiente
      ? 'Guardado en el dispositivo. Se enviará al recuperar la conexión.'
      : bloqueado
        ? `Registrado por ${nombreEnc(r)} (${cuando(fechaDe(r))}). Solo ese encuestador puede modificarlo.`
        : `Registrado por usted (${cuando(fechaDe(r))}). Al guardar se reemplazará el registro anterior.`;
  }

  // ------------------------------------------------------------ fotos del formulario
  const MAX_FOTOS = 3;
  let fotosNuevas = []; // [{ n, blob, url, hora, lat, lon, precision }]
  function pintarFotos() {
    $('#fotos').innerHTML = fotosNuevas.map((f, i) => (f.blob
      ? `<div class="foto-mini"><img src="${f.url}" alt="Foto ${i + 1}"><button type="button" data-quitar="${i}" aria-label="Quitar foto ${i + 1}">×</button></div>`
      : '<div class="foto-mini cargando"></div>')).join('');
    $('#btn-foto').classList.toggle('lleno', fotosNuevas.length >= MAX_FOTOS);
  }
  function soltarFotos() {
    for (const f of fotosNuevas) if (f.url) URL.revokeObjectURL(f.url);
    fotosNuevas = [];
    pintarFotos();
  }
  $('#input-foto').addEventListener('change', async (e) => {
    const archivo = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!archivo || fotosNuevas.length >= MAX_FOTOS) return;
    const f = { hora: new Date().toISOString(), lat: gps.pos ? +gps.pos.lat.toFixed(7) : null, lon: gps.pos ? +gps.pos.lng.toFixed(7) : null, precision: gps.pos ? gps.precision : null };
    fotosNuevas.push(f);
    pintarFotos();
    try {
      f.blob = await comprimir(archivo);
      f.url = URL.createObjectURL(f.blob);
    } catch {
      fotosNuevas = fotosNuevas.filter((x) => x !== f);
      aviso('No se pudo procesar la fotografía. Inténtelo nuevamente.', 'mal');
    }
    pintarFotos();
    revisarFormulario();
  });
  $('#fotos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quitar]');
    if (!b) return;
    const [f] = fotosNuevas.splice(Number(b.dataset.quitar), 1);
    if (f && f.url) URL.revokeObjectURL(f.url);
    pintarFotos();
    revisarFormulario();
  });

  function abrirLote(id) {
    const { feature, capa } = App.lotes.get(id);
    loteAbierto = id;
    soltarFotos();
    inicioFormulario = new Date().toISOString();
    seleccionar(id);
    $('#panel-leyenda').hidden = true;
    $('#btn-leyenda').setAttribute('aria-expanded', 'false');
    cerrarBuscador();
    notaGps('');

    const p = feature.properties;
    const claves = [...new Set(p.claves)];
    const lejania = gps.pos && gps.precision < 100 ? Math.round(App.mapa.distance(gps.pos, capa.getBounds().getCenter())) : null;
    $('#hoja-sobre').textContent = [p.zona || 'Fuera de las zonas', miles(p.area) + ' m²', lejania != null ? `a ${miles(lejania)} m de ti` : ''].filter(Boolean).join(' · ');
    $('#hoja-clave').textContent = claveLegible(claves[0]) + (claves.length > 1 ? `  (+${claves.length - 1})` : '');

    const r = App.respuestas.get(id);
    formulario.reset();
    if (r) {
      for (const q of ['estado', 'uso', 'tipo_equip']) {
        const e = r[q] && formulario.querySelector(`input[name="${q}"][value="${r[q]}"]`);
        if (e) e.checked = true;
      }
      $('#uso-otro').value = r.uso_otro || '';
      $('#observ').value = r.observ || '';
    }
    const nPrevias = r && r.fotos ? r.fotos.length : 0;
    $('#fotos-previas').hidden = !nPrevias;
    $('#fotos-previas').textContent = nPrevias ? `Este predio ya tiene ${nPrevias} foto${nPrevias > 1 ? 's' : ''}. Las que tomes ahora se suman.` : '';
    pintarNotaPrevia(id); // también bloquea el formulario si el predio es de otro encuestador

    const lejos = $('#hoja-lejos');
    lejos.hidden = true;
    if (gps.pos && gps.precision < 60) {
      const m = App.mapa.distance(gps.pos, capa.getBounds().getCenter());
      if (m > 150) {
        lejos.textContent = `Se encuentra a unos ${miles(Math.round(m / 10) * 10)} m de este predio. Verifique que sea el correcto.`;
        lejos.hidden = false;
      }
    }

    const hoja = $('#hoja');
    hoja.classList.add('abierta');
    hoja.setAttribute('aria-hidden', 'false');
    $('.hoja-cuerpo').scrollTop = 0;
    gps.siguiendo = false;
    pintarBotonGps();
    setTimeout(() => { // que el lote quede visible por encima de la hoja
      if (loteAbierto !== id) return;
      App.mapa.panInside(capa.getBounds().getCenter(), { paddingTopLeft: [40, 40], paddingBottomRight: [40, hoja.offsetHeight + 40] });
    }, 240);
  }
  function cerrarLote() {
    if (loteAbierto == null) return;
    loteAbierto = null;
    soltarFotos();
    seleccionar(null);
    const hoja = $('#hoja');
    hoja.classList.remove('abierta');
    hoja.setAttribute('aria-hidden', 'true');
    if (document.activeElement) document.activeElement.blur();
  }
  $('#hoja-cerrar').addEventListener('click', cerrarLote);

  formulario.addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#btn-guardar').disabled || loteAbierto == null) return;
    const uso = esInaccesible() ? CATALOGO.uso.opciones.find((o) => o.id === 'sin_verificar') : opcionUso();
    const props = App.lotes.get(loteAbierto).feature.properties;
    const p = {
      id: loteAbierto,
      gids: props.gids,
      clave: props.claves[0],
      navegador: navegadorCorto(),
      estado: elegido('estado'),
      uso: uso.id,
      tipo_equip: uso.abre === 'tipo_equip' ? elegido('tipo_equip') : '',
      uso_otro: uso.pideTexto ? $('#uso-otro').value.trim() : '',
      // (si el predio es inaccesible, el servidor deja el uso como «Sin verificar»)
      observ: $('#observ').value.trim(),
      lat: gps.pos ? +gps.pos.lat.toFixed(7) : null,
      lon: gps.pos ? +gps.pos.lng.toFixed(7) : null,
      alt: gps.pos ? gps.alt : null,
      precision: gps.pos ? gps.precision : null,
      gps_hora: gps.hora,
      inicio: inicioFormulario,
      fin: new Date().toISOString(),
      device: dispositivo,
      version: CATALOGO.version,
      uuid: (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12)),
    };
    if (fotosNuevas.some((f) => !f.blob)) { aviso('La fotografía aún se está procesando. Espere un momento.'); return; }
    // Las fotos se guardan primero en el teléfono; en la cola solo van sus datos.
    const listas = fotosNuevas.filter((f) => f.blob);
    try {
      for (let i = 0; i < listas.length; i++) await fotoGuardar(`${p.uuid}_${i + 1}`, listas[i].blob);
    } catch {
      aviso('El dispositivo no tiene espacio para guardar las fotografías. Libere espacio o guarde sin fotografías.', 'mal');
      return;
    }
    p.fotos = listas.map((f, i) => ({ n: i + 1, hora: f.hora, lat: f.lat, lon: f.lon, precision: f.precision }));
    // Si había otro envío sin salir del mismo lote, se envían los dos en orden (vale el último y se suman sus fotos).
    cola.push(p);
    guardarCola();
    App.superponerPendientes();
    repintar(p.id);
    cerrarLote();
    pintarCabecera();
    const nFotos = p.fotos.length;
    if (nFotos) aviso(`Enviando ${nFotos} fotografía${nFotos > 1 ? 's' : ''}…`);
    await enviarCola();
    if (cola.some((x) => x.uuid === p.uuid)) aviso('Sin conexión: el registro se guardó en el dispositivo y se enviará automáticamente.');
    else aviso(nFotos ? `Registro guardado con ${nFotos} fotografía${nFotos > 1 ? 's' : ''}.` : 'Registro guardado.', 'bien', { texto: 'Siguiente lote →', alTocar: siguienteLote });
  });

  // ------------------------------------------------------------ GPS
  function pintarBotonGps() { $('#btn-gps').classList.toggle('siguiendo', gps.siguiendo); }
  function notaGps(texto) {
    const n = $('#gps-nota');
    n.hidden = !texto;
    n.textContent = texto || '';
  }
  $('#gps-nota').addEventListener('click', () => notaGps(''));
  function iniciarGps() {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      $('#btn-gps').classList.add('sin-gps');
      notaGps('El GPS requiere una dirección que empiece con https://. Solicite la dirección correcta al responsable. Mientras tanto, ubique el predio manualmente en el mapa.');
      return;
    }
    const mapa = App.mapa;
    mapa.createPane('gps');
    mapa.getPane('gps').style.zIndex = 450;
    mapa.getPane('gps').style.pointerEvents = 'none';
    const limites = L.latLngBounds([...App.lotes.values()].map((l) => l.capa.getBounds())).pad(0.3);

    navigator.geolocation.watchPosition((pos) => {
      if (!$('#gps-nota').textContent.startsWith('Para mostrar')) notaGps('');
      $('#btn-gps').classList.remove('sin-gps');
      gps.pos = L.latLng(pos.coords.latitude, pos.coords.longitude);
      gps.precision = Math.round(pos.coords.accuracy * 10) / 10;
      gps.alt = pos.coords.altitude == null ? null : Math.round(pos.coords.altitude * 10) / 10;
      gps.hora = new Date(pos.timestamp || Date.now()).toISOString();
      const pr = $('#gps-prec');
      pr.hidden = false;
      pr.textContent = '±' + Math.round(gps.precision) + ' m';
      pr.className = 'precision-gps ' + (gps.precision <= 15 ? 'buena' : gps.precision <= 40 ? 'media' : 'mala');
      pr.title = 'Precisión del GPS';
      if (!gps.marcador) {
        gps.circulo = L.circle(gps.pos, { radius: gps.precision, pane: 'gps', interactive: false, color: '#2a78d6', weight: 1.5, opacity: 0.8, fillColor: '#2a78d6', fillOpacity: 0.12 }).addTo(mapa);
        gps.marcador = L.marker(gps.pos, { pane: 'gps', interactive: false, keyboard: false, icon: L.divIcon({ className: 'punto-gps', html: '<i></i>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(mapa);
      } else {
        gps.circulo.setLatLng(gps.pos).setRadius(gps.precision);
        gps.marcador.setLatLng(gps.pos);
      }
      if (gps.primera) {
        gps.primera = false;
        if (limites.contains(gps.pos)) { gps.siguiendo = true; mapa.setView(gps.pos, 18); } else aviso('Su ubicación está fuera del área de trabajo.');
        pintarBotonGps();
      } else if (gps.siguiendo) {
        mapa.panTo(gps.pos);
      }
    }, (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        $('#btn-gps').classList.add('sin-gps');
        notaGps('Para mostrar su posición, autorice el acceso a la ubicación en el navegador y recargue la página.');
      }
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });

    mapa.on('dragstart', () => { gps.siguiendo = false; pintarBotonGps(); });
  }
  // Siguiente lote: abre el predio sin levantar más cercano al GPS (o al centro del mapa si no hay GPS).
  function siguienteLote() {
    const usaGps = gps.pos && gps.precision < 150;
    const ref = usaGps ? gps.pos : App.mapa.getCenter();
    let mejor = null, dmin = Infinity;
    for (const [id, l] of App.lotes) {
      if (App.respuestas.has(id) || id === loteAbierto) continue;
      if (!l.centro) l.centro = l.capa.getBounds().getCenter();
      const d = ref.distanceTo(l.centro);
      if (d < dmin) { dmin = d; mejor = id; }
    }
    if (mejor == null) { aviso('No quedan predios pendientes.', 'bien'); return; }
    gps.siguiendo = false;
    pintarBotonGps();
    $('#panel-leyenda').hidden = true;
    irALote(mejor, 19);
    abrirLote(mejor);
    if (!usaGps) aviso('Sin GPS: se seleccionó el predio pendiente más cercano al centro del mapa.');
  }
  $('#btn-siguiente').addEventListener('click', siguienteLote);

  $('#btn-gps').addEventListener('click', () => {
    if (!gps.pos) { aviso(window.isSecureContext ? 'Buscando señal GPS…' : 'GPS no disponible en esta dirección.'); return; }
    gps.siguiendo = true;
    pintarBotonGps();
    App.mapa.setView(gps.pos, Math.max(App.mapa.getZoom(), 18));
  });

  // ------------------------------------------------------------ acceso: nombre completo en mayúsculas
  const campoNombre = $('#acc-nombre');
  function pedirAcceso() {
    yo = null;
    Sesion.borrar();
    $('#acceso').hidden = false;
    $('#acc-error').textContent = '';
    if (!campoNombre.value) campoNombre.value = leerLocal('predios.nombre') || '';
    revisarNombre();
    campoNombre.focus();
  }
  const limpiar = (t) => t.replace(/\s+/g, ' ').trim();
  function revisarNombre() {
    const palabras = limpiar(campoNombre.value).split(' ').filter((p) => p.replace(/[-']/g, '').length >= 2).length;
    $('#acc-entrar').disabled = palabras < 2; // al menos un nombre y un apellido
  }
  campoNombre.addEventListener('input', () => {
    // todo en mayúsculas mientras se escribe, sin mover el cursor
    const { selectionStart: a, selectionEnd: b } = campoNombre;
    const mayus = campoNombre.value.toUpperCase();
    if (mayus !== campoNombre.value) { campoNombre.value = mayus; campoNombre.setSelectionRange(a, b); }
    $('#acc-error').textContent = '';
    revisarNombre();
  });
  $('#form-acceso').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#acc-entrar').disabled) return;
    $('#acc-error').textContent = '';
    try {
      const d = await api('entrar', { nombre: limpiar(campoNombre.value) });
      yo = { rol: d.rol, nombre: d.nombre, eid: d.eid, token: d.token };
      Sesion.guardar(yo);
      guardarLocal('predios.nombre', yo.nombre);
      $('#acceso').hidden = true;
      arrancar();
    } catch (err) {
      $('#acc-error').textContent = err.estado ? err.message : 'Sin conexión con el servidor. El primer ingreso requiere conexión.';
    }
  });

  let vivo = null;
  async function arrancar() {
    App.miEid = yo ? yo.eid : null;
    pintarCabecera();
    if (!iniciado) {
      iniciado = true;
      try {
        await crearMapa({ alTocarLote: abrirLote });
      } catch (e) {
        iniciado = false;
        if (e.estado === 401) return pedirAcceso();
        aviso('No se pudo cargar el mapa. Verifique la conexión y recargue la página.', 'mal');
        return;
      }
      App.mapa.on('click', () => { cerrarLote(); cerrarBuscador(); $('#panel-leyenda').hidden = true; $('#btn-leyenda').setAttribute('aria-expanded', 'false'); });
      iniciarGps();
    }
    pintarCabecera();
    if (vivo) vivo.reabrir();
    else {
      vivo = conectarEnVivo({
        alEstado: (ok) => { enLinea = ok; pintarCabecera(); if (ok) enviarCola(); },
        alSinSesion: pedirAcceso,
        cadaMs: (CONFIG.segundosConsulta || 20) * 1000,
      });
    }
  }

  // La sesión queda en el celular: la app abre aunque no haya señal.
  const guardada = Sesion.leer();
  if (guardada && guardada.rol === 'encuestador' && guardada.token) { yo = guardada; arrancar(); } else pedirAcceso();
})();
