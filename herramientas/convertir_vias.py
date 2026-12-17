"""Convierte la capa de ejes viales (shapefile de lineas, UTM 17S) a GeoJSON WGS84 para la aplicacion.

Uso:
    python convertir_vias.py <base del shapefile sin extension> public/datos/vias.geojson

Requiere: pip install pyproj
Campos que se conservan: Dist_m (longitud en m) y Zona_int (1 alta, 2 media, 3 baja concentracion).
"""
import json
import struct
import sys

from pyproj import Transformer

base, salida = sys.argv[1], sys.argv[2]
a_wgs84 = Transformer.from_crs(32717, 4326, always_xy=True).transform


def leer_dbf(path):
    with open(path, 'rb') as f:
        h = f.read(32)
        n, hlen, rlen = struct.unpack('<xxxxIHH', h[:12])
        campos = []
        while True:
            d = f.read(32)
            if d[0] == 0x0D:
                break
            campos.append((d[:11].split(b'\0')[0].decode('ascii', 'replace'), d[16]))
        f.seek(hlen)
        filas = []
        for _ in range(n):
            r = f.read(rlen)
            pos, fila = 1, {}
            for nombre, largo in campos:
                fila[nombre] = r[pos:pos + largo].decode('utf-8', 'replace').strip()
                pos += largo
            filas.append(fila)
    return filas


def leer_lineas(path):
    geoms = []
    with open(path, 'rb') as f:
        f.seek(100)
        while True:
            h = f.read(8)
            if len(h) < 8:
                break
            _, largo = struct.unpack('>ii', h)
            c = f.read(largo * 2)
            if struct.unpack('<i', c[:4])[0] == 0:
                geoms.append([])
                continue
            nparts, npts = struct.unpack('<ii', c[36:44])
            parts = list(struct.unpack('<%di' % nparts, c[44:44 + 4 * nparts])) + [npts]
            o = 44 + 4 * nparts
            pts = struct.unpack('<%dd' % (npts * 2), c[o:o + 16 * npts])
            geoms.append([[(pts[2 * j], pts[2 * j + 1]) for j in range(parts[i], parts[i + 1])] for i in range(nparts)])
    return geoms


attrs = leer_dbf(base + '.dbf')
lineas = leer_lineas(base + '.shp')
features = []
for i, (a, partes) in enumerate(zip(attrs, lineas), start=1):
    if not partes:
        continue
    coords = [[[round(v, 6) for v in a_wgs84(x, y)] for x, y in p] for p in partes]
    features.append({
        'type': 'Feature', 'id': i,
        'properties': {'dist_m': round(float(a.get('Dist_m') or 0), 1), 'zona_int': int(float(a.get('Zona_int') or 0))},
        'geometry': {'type': 'LineString', 'coordinates': coords[0]} if len(coords) == 1
        else {'type': 'MultiLineString', 'coordinates': coords},
    })
with open(salida, 'w', encoding='utf-8') as f:
    json.dump({'type': 'FeatureCollection', 'features': features}, f, separators=(',', ':'))
total = sum(ft['properties']['dist_m'] for ft in features)
print(f'{len(features)} ejes, {total / 1000:.2f} km en total')
for z in (1, 2, 3):
    print(f'  Zona_int {z}: {sum(1 for ft in features if ft["properties"]["zona_int"] == z)} ejes')
