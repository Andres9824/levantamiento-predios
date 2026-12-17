# Levantamiento de predios · app de campo sin servidor propio

App web (PWA) para que un equipo de encuestadores levante el **estado y uso del suelo de cada predio** desde el celular, con mapa, fotos, GPS y funcionamiento sin señal, más un **panel en vivo** para el coordinador. No necesita servidor propio:

| Pieza | Dónde vive | Costo |
|---|---|---|
| App de campo y panel | Cloudflare Pages (o cualquier hosting estático) | gratis |
| Servidor (guardar, validar, encuestadores, clave del admin) | Google Apps Script (`servidor_google/Code.gs`) | gratis |
| Respuestas (una fila por envío, con auditoría) | Hoja de Google | gratis |
| Fotos | Carpeta de Google Drive | tu espacio de Google |

Pensada para unos 20 encuestadores a la vez.

> Plantilla pública. No incluye capas catastrales, respuestas, fotos ni direcciones de despliegue reales.
> La capa de ejemplo se **genera** con un script (predios inventados) y nunca se versiona.

## Probarlo en tu PC (sin publicar nada)

Requiere Python 3 y Node 18+.

```bash
python herramientas/generar_demo.py      # crea app/datos/ con 96 predios de demostración
node herramientas/simulador_google.js    # o doble clic en Probar_En_Esta_PC.bat
```

Abre `http://localhost:8795/` (encuestador) y `http://localhost:8795/admin.html` (panel; clave = `CLAVE_ADMIN` de `Code.gs`).
El simulador ejecuta el **mismo** `Code.gs` imitando Sheets y Drive; lo que guardes queda en `simulador_datos/`.

## Usar tu propia capa

```bash
python herramientas/convertir_capa.py <carpeta con PREDIOS.shp y ZONAS.shp> app/datos
```

Genera `predios.geojson` (con clave catastral y zona de cada lote) y `zonas.geojson`. Para vías usa `convertir_vias.py`.
Las preguntas y colores están en `app/catalogo.js` (si los cambias, actualiza también `CATALOGO` en `Code.gs`).

## Publicar

1. **Servidor:** crea una Hoja de Google › Extensiones › Apps Script, pega `servidor_google/Code.gs`, cambia `CLAVE_ADMIN`, ejecuta `autorizar` y despliega como *Aplicación web* (ejecutar como: tú; acceso: cualquier usuario). Copia la URL que termina en `/exec`. Con `clasp`, copia `.clasp.example.json` como `.clasp.json` (ignorado por git).
2. **App:** pega esa URL en `app/config.js` (`servidor: '…/exec'`).
3. **Hosting:** `Preparar_Publicacion_Cloudflare.bat` deja lista la carpeta `publicar_cloudflare/`; súbela a Cloudflare Pages
   (`npx wrangler pages deploy publicar_cloudflare --project-name <tu-proyecto>`).

## Durante y después del levantamiento

- Los encuestadores entran con su nombre; sin señal, las respuestas y fotos quedan en el celular y se envían solas al volver la señal.
- Un predio solo lo corrige quien lo levantó. El panel muestra avance por zona y encuestador, puntos GPS y distancia de cada foto al predio.
- `Exportar_Resultados.bat` descarga todo y crea en `resultados/` un Shapefile, GeoJSON, CSV, el historial de envíos y un respaldo JSON. Para el Shapefile en UTM necesita la geometría original en `capa/predios_utm.json`.

## Estructura

```
app/                 la app que se publica (index.html = encuestador, admin.html = panel)
  config.js          URL del servidor de Google
  catalogo.js        preguntas, opciones y colores
  datos/             capas (generadas, no versionadas)
servidor_google/     Code.gs para Apps Script
herramientas/        demo, conversión de capas, simulador, publicación y exportación
```

## Licencia

MIT. Leaflet, Inter y Archivo conservan sus propias licencias (en `app/vendor/`). Más proyectos en [mi portafolio](https://andres-lema.pages.dev).