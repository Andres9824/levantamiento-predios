// Dirección del servidor: la URL de la aplicación web de Google Apps Script (termina en /exec).
// Se pega aquí antes de publicar en Cloudflare (ver LEEME.md, paso 2).
window.CONFIG = {
  servidor: '', // ejemplo: 'https://script.google.com/macros/s/XXXXXXXX/exec'
  segundosConsulta: 20, // cada cuánto el celular trae lo que levantaron los demás
  segundosPanel: 5,     // cada cuánto se actualiza el panel del administrador
};
