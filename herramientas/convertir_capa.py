"""Convierte la capa de predios (shapefile, UTM 17S) a GeoJSON WGS84 para la aplicacion web.

Uso:
    python convertir_capa.py <carpeta con PREDIOS.shp y ZONAS.shp> public/datos [capa]
    (el tercer argumento es opcional: carpeta para la geometria UTM; por defecto, "capa" junto a "public")

Requiere: pip install pyproj shapely

Que hace:
  - Lee PREDIOS.shp/.dbf y deja UN lote por geometria unica (la capa trae predios repetidos con la
    misma forma y distinto gid; se agrupan y la respuesta vale para todos los gid del grupo).
  - NO copia datos personales (nombres, cedulas): solo gid, clave catastral, area y zona.
  - Asigna a cada lote la zona de influencia (ZONAS) segun su punto interior.
"""
import json
import os
import shutil
import struct
import sys

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import MultiPolygon, Polygon, mapping

origen, salida = sys.argv[1], sys.argv[2]
_tr = Transformer.from_crs(32717, 4326, always_xy=True)


def a_wgs84(coords):
    lon, lat = _tr.transform(coords[:, 0], coords[:, 1])
    return np.column_stack([lon, lat])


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


def leer_shp(path):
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
                geoms.append(None)
                continue
            nparts, npts = struct.unpack('<ii', c[36:44])
            parts = list(struct.unpack('<%di' % nparts, c[44:44 + 4 * nparts])) + [npts]
            o = 44 + 4 * nparts
            pts = struct.unpack('<%dd' % (npts * 2), c[o:o + 16 * npts])
            geoms.append([[(pts[2 * j], pts[2 * j + 1]) for j in range(parts[i], parts[i + 1])]
                          for i in range(nparts)])
    return geoms


def area_signada(a):
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(a, a[1:])) / 2


def a_poligono(anillos):
    """En shapefile los anillos exteriores van en sentido horario y los huecos al reves."""
    ext = [a for a in anillos if area_signada(a) < 0]
    hue = [a for a in anillos if area_signada(a) >= 0]
    if not ext:
        ext, hue = anillos, []
    polis = []
    for e in ext:
        pe = Polygon(e)
        polis.append(Polygon(e, [h for h in hue if Polygon(h).representative_point().within(pe)]))
    g = polis[0] if len(polis) == 1 else MultiPolygon(polis)
    return g if g.is_valid else g.buffer(0)


def redondear(obj, nd=6):
    if isinstance(obj, (list, tuple)):
        return [redondear(o, nd) for o in obj]
    return round(obj, nd)


def geojson_geom(g):
    m = mapping(shapely.transform(g, a_wgs84))
    return {'type': m['type'], 'coordinates': redondear(m['coordinates'])}


# ---- Zonas de influencia -------------------------------------------------------------------
zonas_attr = leer_dbf(origen + '/ZONAS.dbf')
zonas_geom = [a_poligono(a) for a in leer_shp(origen + '/ZONAS.shp')]
zonas = []
for attr, geom in zip(zonas_attr, zonas_geom):
    zonas.append({'zona': attr['ZONA'], 'nombre': attr['NOMBRE'], 'rango_m': int(float(attr['RANGO_M'])),
                  'geom': geom})
zonas.sort(key=lambda z: z['rango_m'])  # de la mas cercana a la mas lejana

# ---- Predios: un lote por geometria unica --------------------------------------------------
attrs = leer_dbf(origen + '/PREDIOS.dbf')
geoms = [a_poligono(a) for a in leer_shp(origen + '/PREDIOS.shp')]
grupos = {}
for attr, geom in zip(attrs, geoms):
    grupos.setdefault(geom.wkb, {'geom': geom, 'filas': []})['filas'].append(attr)

lotes = []
for g in grupos.values():
    punto = g['geom'].representative_point()
    zona = ''
    for z in zonas:  # la primera (mas cercana) que lo contenga
        if z['geom'].contains(punto):
            zona = z['zona']
            break
    filas = sorted(g['filas'], key=lambda f: int(f['gid']))
    gids = [int(f['gid']) for f in filas]
    lotes.append({
        'type': 'Feature',
        'id': gids[0],
        # gids y claves van en paralelo: claves[i] es la clave catastral del gid gids[i]
        'properties': {'gids': gids, 'claves': [f['clave_cat'] for f in filas], 'zona': zona,
                       'area': round(g['geom'].area)},
        'geometry': geojson_geom(g['geom']),
    })
lotes.sort(key=lambda f: f['id'])

with open(salida + '/predios.geojson', 'w', encoding='utf-8') as f:
    json.dump({'type': 'FeatureCollection', 'features': lotes}, f, ensure_ascii=False, separators=(',', ':'))

# Geometria original en UTM 17S, por gid y tal como viene en el shapefile (anillos y su sentido),
# para exportar el Shapefile de resultados en el mismo sistema que la capa original.
# La lee solo el servidor: va en la carpeta "capa", fuera de lo que se publica.
dir_capa = os.path.join(os.path.dirname(os.path.abspath(salida)), '..', 'capa') if len(sys.argv) < 4 else sys.argv[3]
os.makedirs(dir_capa, exist_ok=True)
utm = {}
for attr, anillos in zip(attrs, leer_shp(origen + '/PREDIOS.shp')):
    utm[attr['gid']] = [[[round(x, 3), round(y, 3)] for x, y in a] for a in anillos]
with open(os.path.join(dir_capa, 'predios_utm.json'), 'w', encoding='utf-8') as f:
    json.dump(utm, f, separators=(',', ':'))
shutil.copyfile(origen + '/PREDIOS.prj', os.path.join(dir_capa, 'predios.prj'))

with open(salida + '/zonas.geojson', 'w', encoding='utf-8') as f:
    json.dump({'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {'zona': z['zona'], 'nombre': z['nombre'], 'rango_m': z['rango_m']},
         'geometry': geojson_geom(z['geom'])} for z in zonas]}, f, ensure_ascii=False, separators=(',', ':'))

print('registros en la capa:', len(attrs))
print('lotes unicos:', len(lotes))
for z in zonas:
    print(' ', z['zona'], '|', z['nombre'], '|', z['rango_m'], 'm |',
          sum(1 for l in lotes if l['properties']['zona'] == z['zona']), 'lotes')
print('  fuera de las zonas:', sum(1 for l in lotes if not l['properties']['zona']))
