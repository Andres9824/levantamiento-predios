'use strict';
// Panel del administrador: avance en vivo, lista de encuestadores y descargas.
(function () {
  Sesion.usar('admin');
  let enLinea = null; // null = todavía no hubo respuesta del servidor
  let conectados = []; // ids de encuestadores con señal en los últimos 45 s
  let iniciado = false;
  let globo = null;
  let editando = null; // id del encuestador que se está renombrando
  let capaPuntos = null;

  const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);

  // ------------------------------------------------------------ pestañas
  function mostrarPestana(nombre) {
    for (const b of document.querySelectorAll('.pestanas button')) b.setAttribute('aria-selected', String(b.dataset.pestana === nombre));
    for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== nombre;
    try { sessionStorage.setItem('predios.pestana', nombre); } catch { /* nada */ }
  }
  for (const b of document.querySelectorAll('.pestanas button')) b.addEventListener('click', () => mostrarPestana(b.dataset.pestana));
  try { mostrarPestana(sessionStorage.getItem('predios.pestana') || 'avance'); } catch { mostrarPestana('avance'); }

  // ------------------------------------------------------------ Avance
  function barras(el, filas) {
    $(el).innerHTML = filas.map((f) => `
      <li class="${f.color ? '' : 'sin-muestra'}" title="${esc(f.nombre)}: ${miles(f.n)} de ${miles(f.total)}">
        ${f.color ? `<i class="muestra" style="background:${f.color}"></i>` : ''}
        <span>${esc(f.nombre)}</span>
        <span class="valor">${f.textoValor}</span>
        <div class="pista"><div style="width:${f.total ? (f.n / f.total) * 100 : 0}%;background:${f.color || 'var(--acento)'}"></div></div>
      </li>`).join('');
  }
  const usoTexto = (r) => (r.uso === 'otro' ? `Otro: ${r.uso_otro}`
    : r.uso === 'equipamiento' && r.tipo_equip ? `Equipamiento · ${CATALOGO.nombre('tipo_equip', r.tipo_equip)}` : CATALOGO.nombre('uso', r.uso));

  function pintarAvance() {
    const hechos = App.respuestas.size;
    for (const q of ['estado', 'uso']) {
      const n = conteos(q);
      barras('#barras-' + q, CATALOGO[q].opciones.map((o) => ({
        nombre: o.nombre, n: n[o.id], total: hechos, color: o.color,
        textoValor: `${miles(n[o.id])}<small>${pct(n[o.id], hechos)} %</small>`,
      })));
    }
    const nEquip = conteos('uso').equipamiento;
    $('#sec-equip').hidden = !nEquip;
    if (nEquip) {
      const t = conteos('tipo_equip');
      barras('#barras-tipo_equip', CATALOGO.tipo_equip.opciones.map((o) => ({
        nombre: o.nombre, n: t[o.id], total: nEquip, color: null, textoValor: `${miles(t[o.id])}<small>${pct(t[o.id], nEquip)} %</small>`,
      })));
    }
    const zonas = new Map();
    for (const [id, l] of App.lotes) {
      const z = l.feature.properties.zona || 'Fuera de las zonas';
      if (!zonas.has(z)) zonas.set(z, { total: 0, hechos: 0 });
      zonas.get(z).total++;
      if (App.respuestas.has(id)) zonas.get(z).hechos++;
    }
    barras('#barras-zona', [...zonas.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([z, v]) => ({
      nombre: z, n: v.hechos, total: v.total, color: null,
      textoValor: `${miles(v.hechos)} / ${miles(v.total)}<small>${pct(v.hechos, v.total)} %</small>`,
    })));

    const recientes = [...App.respuestas.values()].sort((a, b) => (fechaDe(a) < fechaDe(b) ? 1 : -1)).slice(0, 80);
    $('#actividad').innerHTML = recientes.map((r) => {
      const l = App.lotes.get(r.id);
      const clave = l ? l.feature.properties.claves[0] : String(r.id);
      return `<li><button type="button" data-id="${r.id}"><span class="avatar">${esc(iniciales(nombreEnc(r)))}</span><span class="txt">
        <div class="que">${esc(CATALOGO.nombre('estado', r.estado))} · ${esc(usoTexto(r))}${r.fotos && r.fotos.length ? ` · ${r.fotos.length} foto${r.fotos.length > 1 ? 's' : ''}` : ''}</div>
        <div class="quien"><span>${esc(nombreEnc(r))} · ${esc(claveLegible(clave))}</span><span>${cuando(fechaDe(r))}</span></div>
      </span></button></li>`;
    }).join('');
    $('#sin-actividad').hidden = recientes.length > 0;
    for (const b of document.querySelectorAll('.segmentos button')) b.setAttribute('aria-pressed', String(b.dataset.modo === App.modo));
  }

  // ------------------------------------------------------------ Encuestadores
  function pintarEquipo(forzar) {
    if (editando && !forzar) return; // no borrar lo que se está escribiendo al renombrar
    const enlace = location.origin + '/';
    $('#enlace-campo').textContent = enlace;
    $('#enlace-local').hidden = !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(location.origin);

    const stats = new Map();
    for (const r of App.respuestas.values()) {
      const s = stats.get(r.eid) || { n: 0, ultima: '' };
      s.n++;
      if (fechaDe(r) > s.ultima) s.ultima = fechaDe(r);
      stats.set(r.eid, s);
    }
    const lista = [...App.encuestadores].sort((a, b) => (b.activo - a.activo) || ((stats.get(b.id) || { n: 0 }).n - (stats.get(a.id) || { n: 0 }).n) || a.nombre.localeCompare(b.nombre, 'es'));
    const maxN = Math.max(1, ...lista.map((e) => (stats.get(e.id) || { n: 0 }).n));
    $('#lista-enc').innerHTML = lista.map((e) => {
      const s = stats.get(e.id) || { n: 0, ultima: '' };
      const activoAhora = conectados.includes(e.id);
      if (editando === e.id) {
        return `<li><span class="avatar">${esc(iniciales(e.nombre))}</span>
          <div class="datos"><input id="renombrar" class="nombre-mayus" value="${esc(e.nombre)}" maxlength="80" aria-label="Nuevo nombre"></div>
          <div class="acciones"><button class="boton chico principal" data-guardar="${e.id}" type="button">Guardar</button>
          <button class="boton chico" data-cancelar type="button">Cancelar</button></div></li>`;
      }
      return `<li class="${e.activo ? '' : 'inactivo'}"><span class="avatar">${esc(iniciales(e.nombre))}</span>
        <div class="datos"><b>${esc(e.nombre)}${activoAhora ? '<i class="en-linea" title="Conectado ahora"></i>' : ''}</b>
          <span>${miles(s.n)} lote${s.n === 1 ? '' : 's'}${s.ultima ? ' · último ' + cuando(s.ultima) : ''}${e.activo ? '' : ' · desactivado'}</span>
          <div class="mini-barra"><div style="width:${(s.n / maxN) * 100}%"></div></div></div>
        <div class="acciones">
          <button class="boton chico" data-editar="${e.id}" type="button">Renombrar</button>
          <button class="boton chico${e.activo ? ' peligro' : ''}" data-activo="${e.id}" data-valor="${!e.activo}" type="button">${e.activo ? 'Desactivar' : 'Activar'}</button>
        </div></li>`;
    }).join('');
    $('#sin-encuestadores').hidden = lista.length > 0;
    const activos = App.encuestadores.filter((e) => e.activo).length;
    $('#resumen-equipo').textContent = `${activos} activo${activos === 1 ? '' : 's'}` + (conectados.length ? ` · ${conectados.length} en línea` : '');
    const chip = $('#chip-conectados');
    chip.hidden = !conectados.length;
    chip.textContent = conectados.length;
    chip.title = 'Encuestadores conectados ahora';
    if (editando) { const i = $('#renombrar'); if (i && document.activeElement !== i) { i.focus(); i.select(); } }
  }
  $('#btn-copiar').addEventListener('click', async () => {
    const t = $('#enlace-campo').textContent;
    try { await navigator.clipboard.writeText(t); aviso('Enlace copiado', 'bien'); } catch {
      const r = document.createRange(); r.selectNodeContents($('#enlace-campo'));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      aviso('Seleccione y copie el enlace.');
    }
  });
  $('#lista-enc').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.editar) { editando = b.dataset.editar; pintarEquipo(true); return; }
    if ('cancelar' in b.dataset) { editando = null; pintarEquipo(true); return; }
    const id = b.dataset.guardar || b.dataset.activo;
    const cuerpo = b.dataset.guardar ? { nombre: $('#renombrar').value } : { activo: b.dataset.valor === 'true' };
    try {
      await api('encuestador', Object.assign({ eid: id }, cuerpo));
      editando = null;
      await sincronizar();
      pintar();
    } catch (err) { aviso(err.message, 'mal'); }
  });
  $('#lista-enc').addEventListener('keydown', (e) => {
    if (e.target.id !== 'renombrar') return;
    if (e.key === 'Enter') $('[data-guardar]').click();
    if (e.key === 'Escape') { editando = null; pintarEquipo(true); }
  });

  // ------------------------------------------------------------ Datos en Google, respaldo y reinicio
  function leerInfo() {
    api('info').then((d) => {
      $('#link-hoja').href = d.hoja;
      $('#link-fotos').href = d.fotos;
    }).catch(() => {});
  }
  function descargar(nombre, texto, tipo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([texto], { type: tipo }));
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const sello = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Guayaquil' }).slice(0, 16).replace(' ', '_').replace(':', 'h');
  $('#btn-respaldo').addEventListener('click', async () => {
    try {
      const d = await api('historial');
      descargar(`respaldo_levantamiento_${sello()}.json`, JSON.stringify(d), 'application/json');
      aviso(`Respaldo descargado: ${miles(d.registros.length)} registros`, 'bien');
    } catch (err) { aviso(err.message, 'mal'); }
  });
  $('#btn-reiniciar').addEventListener('click', async () => {
    const t = prompt('Esto deja el levantamiento en CERO para todos (lo anterior queda archivado en la hoja de Google).\nPara confirmar, escriba REINICIAR');
    if (t !== 'REINICIAR') { if (t !== null) aviso('No se reinició: no se escribió REINICIAR.', 'mal'); return; }
    try { await api('reiniciar', { confirmar: 'REINICIAR' }); await recargarRespuestas(); aviso('El levantamiento quedó en cero.', 'bien'); } catch (err) { aviso(err.message, 'mal'); }
  });

  // Distancia del GPS al predio (auditoría), calculada aquí con el polígono del lote.
  function distanciaGps(r) {
    if (r.lat == null || r.lon == null || !App.lotes.has(r.id)) return null;
    if (r._dist === undefined) r._dist = distanciaALote(r.lat, r.lon, App.lotes.get(r.id).feature);
    return r._dist;
  }

  // ------------------------------------------------------------ todo junto
  function pintar() {
    const hechos = App.respuestas.size;
    const total = App.lotes.size;
    $('#n-hechos').textContent = miles(hechos);
    $('#n-resumen').textContent = total ? `de ${miles(total)} · ${pct(hechos, total)} %` : '';
    pintarIndicadores();
    $('#barra-avance').style.width = (total ? (hechos / total) * 100 : 0) + '%';
    $('.progreso').setAttribute('aria-valuenow', pct(hechos, total));
    const c = $('#conexion');
    c.classList.toggle('viva', !!enLinea);
    c.classList.toggle('caida', enLinea === false);
    $('span', c).textContent = enLinea ? 'En vivo' : enLinea === null ? 'Conectando…' : 'Sin conexión';
    pintarAvance();
    pintarEquipo();
    pintarPuntos();
    if (globo && globo.isOpen()) { // se redibuja solo si cambió (para no deshacer un "¿Seguro?" a medias)
      const nuevo = contenidoGlobo(globo.idLote);
      if (nuevo !== globo.html) { globo.html = nuevo; globo.setContent(nuevo); }
    }
  }
  App.alCambiar = pintar;

  // ------------------------------------------------------------ indicadores, ritmo del día y filtro por encuestador
  const horaLocal = (iso) => Number(new Date(iso).toLocaleString('en-US', { timeZone: 'America/Guayaquil', hour: 'numeric', hour12: false })) % 24;
  const diaLocal = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'America/Guayaquil' });
  function pintarIndicadores() {
    const activos = App.encuestadores.filter((e) => e.activo).length;
    $('#kpi-conectados').textContent = miles(conectados.length);
    $('#kpi-enc').textContent = `de ${miles(activos)}`;
    const ahora = Date.now();
    const resp = [...App.respuestas.values()];
    const ultimaHora = resp.filter((r) => ahora - Date.parse(fechaDe(r)) < 3600000).length;
    $('#kpi-hora').textContent = miles(ultimaHora);
    const quienes = new Set(resp.filter((r) => ahora - Date.parse(fechaDe(r)) < 3600000).map((r) => r.eid)).size;
    $('#kpi-hora-det').textContent = ultimaHora ? `entre ${quienes} persona${quienes === 1 ? '' : 's'}` : 'sin envíos en la última hora';
    let fotos = 0, conFoto = 0;
    for (const r of resp) { const n = (r.fotos || []).length; fotos += n; if (n) conFoto++; }
    $('#kpi-fotos').textContent = miles(fotos);
    $('#kpi-fotos-det').textContent = `en ${miles(conFoto)} predio${conFoto === 1 ? '' : 's'}`;
    $('#actualizado').textContent = 'Actualizado ' + new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // ritmo: predios por hora de hoy, de 7:00 a 18:00 (se amplía si hay envíos fuera de ese horario)
    const hoy = diaLocal(new Date().toISOString());
    const porHora = new Map();
    for (const r of resp) if (diaLocal(fechaDe(r)) === hoy) { const h = horaLocal(fechaDe(r)); porHora.set(h, (porHora.get(h) || 0) + 1); }
    const horas = [...porHora.keys()];
    const desde = Math.min(7, ...horas), hasta = Math.max(18, ...horas);
    const maxH = Math.max(1, ...porHora.values());
    const horaActual = horaLocal(new Date().toISOString());
    let html = '';
    for (let h = desde; h <= hasta; h++) {
      const n = porHora.get(h) || 0;
      html += `<div class="col" title="${h}:00 a ${h + 1}:00 · ${n} predios"><div class="barra${n ? '' : ' vacia'}${h === horaActual ? ' ahora' : ''}" style="height:${n ? Math.max(4, (n / maxH) * 100) : 2}%">${n ? `<b>${n}</b>` : ''}</div><span class="hora">${h}</span></div>`;
    }
    $('#ritmo').innerHTML = html;
    const hoyN = [...porHora.values()].reduce((a, b) => a + b, 0);
    $('#ritmo-total').textContent = `${miles(hoyN)} hoy`;

    // filtro del mapa por encuestador
    const sel = $('#filtro-enc');
    const opciones = '<option value="">Todos los encuestadores</option>' + [...App.encuestadores].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .map((e) => `<option value="${esc(e.id)}">${esc(e.nombre)}</option>`).join('');
    if (sel.dataset.opciones !== opciones) { const v = sel.value; sel.innerHTML = opciones; sel.dataset.opciones = opciones; sel.value = v; }
  }
  $('#filtro-enc').addEventListener('change', (e) => {
    App.filtroEid = e.target.value || null;
    repintarTodo();
    pintarPuntos(true);
    // con los puntos a la vista, al elegir un encuestador el mapa se acerca a su zona de trabajo
    if (App.filtroEid && capaPuntos && App.mapa.hasLayer(capaPuntos)) {
      const b = [];
      for (const r of App.respuestas.values()) {
        if (r.eid !== App.filtroEid) continue;
        if (r.lat != null) b.push([r.lat, r.lon]);
        for (const f of r.fotos || []) if (f.lat != null) b.push([f.lat, f.lon]);
      }
      if (b.length) App.mapa.fitBounds(b, { padding: [50, 50], maxZoom: 18 });
    }
  });
  $('#btn-puntos').addEventListener('click', () => {
    if (!capaPuntos) return;
    if (App.mapa.hasLayer(capaPuntos)) App.mapa.removeLayer(capaPuntos); else App.mapa.addLayer(capaPuntos);
  });

  // Puntos GPS: dónde estaba el celular al guardar cada predio y al tomar cada foto.
  // Se activan con el botón «Puntos GPS» (o en el control de capas) y respetan el filtro por encuestador.
  // Un punto a más de LEJOS metros del predio se pinta en rojo/naranja, con una línea punteada hasta el predio.
  const LEJOS = 30;
  let rendPuntos = null, firmaPuntos = '';
  const textoDist = (d) => (d == null ? '' : d === 0 ? 'dentro del predio' : `a ${miles(Math.round(d))} m del predio`);
  const horaCorta = (iso) => (iso ? new Date(iso).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  function pintarPuntos(forzar) {
    if (!capaPuntos) return;
    const visible = App.mapa.hasLayer(capaPuntos);
    $('#btn-puntos').setAttribute('aria-pressed', String(visible));
    $('#leyenda-puntos').hidden = !visible;
    if (!visible) { if (firmaPuntos) { capaPuntos.clearLayers(); firmaPuntos = ''; } return; }
    let ultima = '';
    for (const r of App.respuestas.values()) { const f = fechaDe(r) || ''; if (f > ultima) ultima = f; }
    const firma = [App.respuestas.size, ultima, App.filtroEid || ''].join('|');
    if (!forzar && firma === firmaPuntos) return; // nada cambió: no se redibuja
    firmaPuntos = firma;
    capaPuntos.clearLayers();
    const linea = (a, b, color) => L.polyline([a, b], { renderer: rendPuntos, color, weight: 1.2, opacity: 0.8, dashArray: '4 4', interactive: false }).addTo(capaPuntos);
    let nGuardar = 0, lejosGuardar = 0, nFotos = 0, lejosFotos = 0;
    for (const r of App.respuestas.values()) {
      if (App.filtroEid && r.eid !== App.filtroEid) continue;
      const lote = App.lotes.get(r.id);
      const centro = lote ? lote.capa.getBounds().getCenter() : null;
      const quien = `<b>${esc(nombreEnc(r))}</b><br>${esc(claveLegible(r.clave || (lote ? lote.feature.properties.claves[0] : '')))}`;
      for (const f of r.fotos || []) {
        if (f.lat == null || f.lon == null) continue;
        const d = lote ? distanciaALote(f.lat, f.lon, lote.feature) : null;
        const lejos = d > LEJOS;
        nFotos++; if (lejos) lejosFotos++;
        if (lejos && centro) linea([f.lat, f.lon], centro, '#e0662b');
        L.circleMarker([f.lat, f.lon], { renderer: rendPuntos, radius: 4, color: '#ffffff', weight: 1, fillColor: lejos ? '#e0662b' : '#2a78d6', fillOpacity: 1 })
          .bindTooltip(`${quien}<br>Foto · ${horaCorta(f.hora)} · ±${f.precision ?? '?'} m<br>${textoDist(d)}`)
          .on('click', () => abrirLote(r.id)).addTo(capaPuntos);
      }
      if (r.lat == null || r.lon == null) continue;
      const d = distanciaGps(r);
      const lejos = d > LEJOS;
      nGuardar++; if (lejos) lejosGuardar++;
      if (lejos && centro) linea([r.lat, r.lon], centro, '#c43a3a');
      L.circleMarker([r.lat, r.lon], { renderer: rendPuntos, radius: 5.5, color: '#ffffff', weight: 1.5, fillColor: lejos ? '#c43a3a' : '#111a17', fillOpacity: 1 })
        .bindTooltip(`${quien}<br>Al guardar · ${horaCorta(r.fin || fechaDe(r))} · ±${r.precision ?? '?'} m<br>${textoDist(d)}`)
        .on('click', () => abrirLote(r.id)).addTo(capaPuntos);
    }
    $('#resumen-puntos').textContent = `${miles(nGuardar)} al guardar (${miles(lejosGuardar)} lejos) · ${miles(nFotos)} fotos (${miles(lejosFotos)} lejos)`;
  }

  // ------------------------------------------------------------ detalle de un lote
  function contenidoGlobo(id) {
    const p = App.lotes.get(id).feature.properties;
    const r = App.respuestas.get(id);
    const claves = [...new Set(p.claves)].map(claveLegible).join('<br>');
    let h = `<div class="globo"><div class="clave">${claves}</div>
      <div class="sub">${esc(p.zona || 'Fuera de las zonas')} · ${miles(p.area)} m² · gid ${p.gids.join(', ')}</div>`;
    if (!r) return h + '<p style="margin-top:8px">Sin levantar.</p></div>';
    const dur = r.inicio && r.fin ? Math.round((Date.parse(r.fin) - Date.parse(r.inicio)) / 1000) : null;
    const gpsTxt = r.lat != null
      ? `±${r.precision} m${distanciaGps(r) != null ? (distanciaGps(r) === 0 ? ' · dentro del predio' : ` · a ${miles(Math.round(distanciaGps(r)))} m`) : ''}`
      : 'sin posición';
    h += `<dl>
      <dt>Estado</dt><dd>${esc(CATALOGO.nombre('estado', r.estado))}</dd>
      <dt>Uso</dt><dd>${esc(usoTexto(r))}</dd>
      ${r.observ ? `<dt>Observ.</dt><dd>${esc(r.observ)}</dd>` : ''}
      <dt>Levantó</dt><dd>${esc(nombreEnc(r))}</dd>
      <dt>Cuándo</dt><dd>${cuando(fechaDe(r))}</dd>
    </dl>
    ${r.fotos && r.fotos.length ? `<div class="fotos-globo">${r.fotos.map((f) => `<a href="${urlFoto(f)}" target="_blank" rel="noopener" title="${esc(f.archivo)}"><img src="${urlFoto(f, true)}" alt="Foto del predio" loading="lazy" referrerpolicy="no-referrer"></a>`).join('')}</div>` : ''}
    <dl class="audit">
      <dt>GPS</dt><dd>${gpsTxt}</dd>
      ${dur != null && dur >= 0 ? `<dt>Duración</dt><dd>${dur < 120 ? dur + ' s' : Math.round(dur / 60) + ' min'}</dd>` : ''}
      ${r.navegador ? `<dt>Equipo</dt><dd>${esc(r.navegador)}</dd>` : ''}
      ${r.device ? `<dt>Celular</dt><dd>${esc(r.device)}</dd>` : ''}
      <dt>Envío</dt><dd>n.º ${r.n || '—'} · formulario ${esc(r.version || '')}</dd>
    </dl>
    <button class="boton chico peligro" type="button" data-borrar="${id}">Borrar respuesta</button></div>`;
    return h;
  }
  function abrirLote(id) {
    const { capa } = App.lotes.get(id);
    seleccionar(id);
    const html = contenidoGlobo(id);
    globo = L.popup({ maxWidth: 340, autoPanPadding: [30, 30] }).setLatLng(capa.getBounds().getCenter()).setContent(html);
    globo.idLote = id;
    globo.html = html;
    globo.on('remove', () => { if (App.seleccionado === id) seleccionar(null); });
    globo.openOn(App.mapa);
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-borrar]');
    if (b) {
      if (!b.dataset.confirmado) {
        b.dataset.confirmado = '1';
        b.textContent = '¿Confirmar? Pulse otra vez para borrar';
        return;
      }
      try { await api('borrar', { id: Number(b.dataset.borrar) }); await sincronizar(); aviso('Registro borrado.'); } catch (err) { aviso(err.message, 'mal'); }
      return;
    }
    const a = e.target.closest('.actividad button, #buscar-resultados button[data-id]');
    if (a) {
      const id = Number(a.dataset.id);
      if (!App.lotes.has(id)) return;
      irALote(id);
      abrirLote(id);
    }
  });
  $('#buscar-texto').addEventListener('input', () => {
    const q = $('#buscar-texto').value;
    const ids = buscarLotes(q);
    $('#buscar-resultados').innerHTML = !q.trim() ? '' : q.replace(/\s/g, '').length < 3
      ? '<li class="vacio">Ingrese al menos 3 dígitos.</li>'
      : ids.length
        ? ids.map((id) => {
          const p = App.lotes.get(id).feature.properties;
          return `<li><button type="button" data-id="${id}">${esc(claveLegible(p.claves[0]))}<small>${App.respuestas.has(id) ? 'Levantado' : 'Sin levantar'}</small></button></li>`;
        }).join('')
        : '<li class="vacio">Ningún predio con esa clave.</li>';
  });

  for (const b of document.querySelectorAll('.segmentos button')) {
    b.addEventListener('click', () => { App.modo = b.dataset.modo; repintarTodo(); pintar(); });
  }

  // ------------------------------------------------------------ acceso y arranque
  function pedirAcceso() {
    Sesion.borrar();
    $('#acceso').hidden = false;
    $('#acc-clave').focus();
  }
  $('#form-acceso').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#acc-error').textContent = '';
    try {
      const d = await api('admin_entrar', { clave: $('#acc-clave').value });
      Sesion.guardar({ rol: 'admin', nombre: d.nombre, token: d.token });
      $('#acc-clave').value = '';
      $('#acceso').hidden = true;
      arrancar();
    } catch (err) {
      $('#acc-error').textContent = err.estado ? err.message : 'No hay conexión con el servidor.';
    }
  });

  let vivo = null;
  async function arrancar() {
    if (!iniciado) {
      iniciado = true;
      try {
        await crearMapa({ alTocarLote: abrirLote, controlZoom: true });
      } catch (e) {
        iniciado = false;
        if (e.estado === 401) return pedirAcceso();
        aviso('No se pudo cargar el mapa. Vuelve a cargar la página.', 'mal');
        return;
      }
      leerInfo();
      App.mapa.createPane('puntos').style.zIndex = 450; // encima de los predios y las vías
      rendPuntos = L.canvas({ pane: 'puntos', padding: 0.3 });
      capaPuntos = L.layerGroup();
      App.controlCapas.addOverlay(capaPuntos, 'Puntos GPS');
      App.mapa.on('layeradd layerremove', (e) => { if (e.layer === capaPuntos) pintarPuntos(true); });
    }
    pintar();
    if (vivo) vivo.reabrir();
    else {
      vivo = conectarEnVivo({
        alEstado: (ok) => { if (ok !== enLinea) { enLinea = ok; pintar(); } },
        alSinSesion: pedirAcceso,
        alConectados: (ids) => { if (ids.join('|') !== conectados.join('|')) { conectados = ids; pintar(); } },
        cadaMs: (CONFIG.segundosPanel || 10) * 1000, // el panel consulta seguido para saber quién está conectado
      });
    }
  }

  const guardada = Sesion.leer();
  if (guardada && guardada.rol === 'admin' && guardada.token) arrancar(); else pedirAcceso();
})();
