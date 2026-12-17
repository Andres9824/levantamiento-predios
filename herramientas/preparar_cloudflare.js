'use strict';
// Prepara la carpeta "publicar_cloudflare" con la app lista para subir a Cloudflare Pages.
//  - Comprueba que config.js tenga la dirección del servidor de Google (…/exec).
//  - Copia solo la carpeta app/ (no incluye Code.gs ni la clave del administrador, ni datos).
//  - Pone en sw.js una versión nueva calculada del contenido, para que los celulares tomen los cambios.
//  - Agrega el archivo _headers de Cloudflare.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const APP = path.join(RAIZ, 'app');
const DESTINO = path.join(RAIZ, 'publicar_cloudflare');

function fallar(msg) { console.error('\n  ERROR: ' + msg + '\n  No suba la carpeta.\n'); process.exit(1); }

const config = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const servidor = (/servidor:\s*'([^']*)'/.exec(config) || [])[1] || '';
if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(servidor)) {
  fallar("Falta la dirección de Google en app/config.js.\n  Debe quedar así:  servidor: 'https://script.google.com/macros/s/XXXXXXXX/exec',");
}

fs.rmSync(DESTINO, { recursive: true, force: true });
const hash = crypto.createHash('sha256');
let n = 0;
(function copiar(dir) {
  for (const nombre of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, nombre);
    const rel = path.relative(APP, abs);
    if (fs.statSync(abs).isDirectory()) { copiar(abs); continue; }
    const dest = path.join(DESTINO, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(abs, dest);
    hash.update(rel).update(fs.readFileSync(abs));
    n++;
  }
})(APP);

const version = 'predios-' + hash.digest('hex').slice(0, 10);
const sw = path.join(DESTINO, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`));

fs.writeFileSync(path.join(DESTINO, '_headers'), [
  '/sw.js', '  Cache-Control: no-cache', '',
  '/config.js', '  Cache-Control: no-cache', '',
  '/*', '  X-Content-Type-Options: nosniff', '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Permissions-Policy: geolocation=(self), camera=(self)', '',
].join('\n'));

for (const prohibido of ['Code.gs', 'config.json', 'respaldo', 'resultados']) {
  if (fs.readdirSync(DESTINO).some((f) => f.includes(prohibido))) fallar('quedó un archivo privado: ' + prohibido);
}
console.log(`\n  Listo: ${n + 1} archivos en ${DESTINO}`);
console.log(`  Servidor: ${servidor}`);
console.log(`  Versión de la app: ${version}\n`);
