// Catálogo de preguntas y colores. Lo usan el servidor (validación y exportación) y las dos páginas.
// Para cambiar una opción o un color, este es el único archivo que hay que tocar.
// Si cambias preguntas u opciones, sube también la VERSION: queda registrada en cada respuesta.
(function (raiz) {
  const CATALOGO = {
    version: '2026-12-10 v5',
    estado: {
      titulo: 'Estado del lote',
      opciones: [
        { id: 'vacio', nombre: 'Vacío', color: '#eda100' },
        { id: 'construido', nombre: 'Construido', color: '#2a78d6' },
        { id: 'en_construccion', nombre: 'En construcción', color: '#e87ba4' },
        { id: 'fraccionado', nombre: 'Fraccionado', color: '#008300' },
        // No se pudo ver ni acceder: no se confirma la información y no se pregunta el uso del suelo.
        { id: 'inaccesible', nombre: 'Predio inaccesible', color: '#3b3a37', ancha: true, nota: 'No se pudo ver ni acceder; la información no se confirma.' },
      ],
    },
    uso: {
      titulo: 'Uso del suelo',
      opciones: [
        { id: 'residencial', nombre: 'Residencial', color: '#eda100' },
        { id: 'comercio_servicios', nombre: 'Comercio y Servicios', color: '#e34948' },
        { id: 'mixto', nombre: 'Mixto', color: '#4a3aa7' },
        { id: 'mixto_res_agricola', nombre: 'Mixto Residencial – Agrícola', color: '#7d8f1c' },
        { id: 'mixto_res_comercio', nombre: 'Mixto Residencial – Comercio', color: '#b356c6' },
        { id: 'agropecuario', nombre: 'Agropecuario', color: '#1baf7a' },
        { id: 'equipamiento', nombre: 'Equipamiento', color: '#2a78d6', abre: 'tipo_equip' },
        { id: 'otro', nombre: 'Otro', color: '#52514e', pideTexto: true },
        { id: 'sin_uso', nombre: 'Sin uso evidente', color: '#c9a77c' },
        { id: 'no_aplica', nombre: 'No aplica', color: '#b3b1a9' },
        // Se asigna sola cuando el predio es inaccesible; no aparece como opción en el formulario.
        { id: 'sin_verificar', nombre: 'Sin verificar (inaccesible)', color: '#3b3a37', oculta: true },
      ],
    },
    // Solo se pregunta cuando el uso del suelo es "Equipamiento".
    tipo_equip: {
      titulo: 'Tipo de equipamiento',
      opciones: [
        { id: 'educativo', nombre: 'Educativo' },
        { id: 'salud', nombre: 'Salud' },
        { id: 'recreativo_deportivo', nombre: 'Recreativo / Deportivo' },
        { id: 'cultura_religioso', nombre: 'Cultura / Religioso' },
        { id: 'administrativo', nombre: 'Administrativo Gubernamental' },
        { id: 'seguridad_emergencia', nombre: 'Seguridad y Emergencia' },
        { id: 'comercial_transporte', nombre: 'Comercial y Transporte' },
      ],
    },
    observaciones: { titulo: 'Observaciones', max: 500 },
  };
  CATALOGO.nombre = function (pregunta, id) {
    const o = CATALOGO[pregunta].opciones.find((x) => x.id === id);
    return o ? o.nombre : '';
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = CATALOGO;
  else raiz.CATALOGO = CATALOGO;
})(typeof window !== 'undefined' ? window : globalThis);
