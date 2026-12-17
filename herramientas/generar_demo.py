"""Genera una capa de DEMOSTRACIÓN (predios, vías y zonas inventados) en app/datos/.

Uso:  python herramientas/generar_demo.py

Sirve para probar la app sin datos reales. Para un levantamiento de verdad, convierta su
capa catastral con herramientas/convertir_capa.py (esa salida nunca se sube al repositorio).
"""
import json
import random
from pathlib import Path

random.seed(7)
DESTINO = Path(__file__).resolve().parent.parent / "app" / "datos"
LAT0, LON0 = -0.2000, -78.5000   # punto de partida arbitrario
M_LAT = 1 / 110_574               # grados por metro (aprox.)
M_LON = 1 / 111_320

MANZANAS_X, MANZANAS_Y = 4, 3     # manzanas
LOTES_X, LOTES_Y = 4, 2           # lotes por manzana
LADO_LOTE = 22                    # m
CALLE = 12                        # m


def punto(x_m: float, y_m: float) -> list[float]:
    return [round(LON0 + x_m * M_LON, 6), round(LAT0 + y_m * M_LAT, 6)]


def rect(x0, y0, x1, y1):
    return [[punto(x0, y0), punto(x1, y0), punto(x1, y1), punto(x0, y1), punto(x0, y0)]]


def main() -> None:
    DESTINO.mkdir(parents=True, exist_ok=True)
    manzana_w = LOTES_X * LADO_LOTE
    manzana_h = LOTES_Y * LADO_LOTE
    ancho = MANZANAS_X * (manzana_w + CALLE)
    alto = MANZANAS_Y * (manzana_h + CALLE)

    predios, gid = [], 0
    for mx in range(MANZANAS_X):
        for my in range(MANZANAS_Y):
            bx = mx * (manzana_w + CALLE)
            by = my * (manzana_h + CALLE)
            zona = "Zona 1" if mx < MANZANAS_X / 2 else "Zona 2"
            for lx in range(LOTES_X):
                for ly in range(LOTES_Y):
                    gid += 1
                    x0, y0 = bx + lx * LADO_LOTE, by + ly * LADO_LOTE
                    clave = f"9999{mx:02d}{my:02d}{gid:03d}" + "0" * 12
                    predios.append({
                        "type": "Feature", "id": gid,
                        "properties": {"gids": [gid], "claves": [clave], "zona": zona,
                                        "area": LADO_LOTE * LADO_LOTE + random.randint(-40, 40)},
                        "geometry": {"type": "Polygon", "coordinates": rect(x0, y0, x0 + LADO_LOTE, y0 + LADO_LOTE)},
                    })

    vias, vid = [], 0
    for i in range(MANZANAS_X):
        x = i * (manzana_w + CALLE) + manzana_w + CALLE / 2
        vid += 1
        vias.append({"type": "Feature", "id": vid, "properties": {"dist_m": round(alto, 1), "zona_int": 1},
                     "geometry": {"type": "LineString", "coordinates": [punto(x, -CALLE), punto(x, alto)]}})
    for j in range(MANZANAS_Y):
        y = j * (manzana_h + CALLE) + manzana_h + CALLE / 2
        vid += 1
        vias.append({"type": "Feature", "id": vid, "properties": {"dist_m": round(ancho, 1), "zona_int": 1},
                     "geometry": {"type": "LineString", "coordinates": [punto(-CALLE, y), punto(ancho, y)]}})

    mitad = ancho / 2
    zonas = [
        {"type": "Feature", "properties": {"zona": "Zona 1", "nombre": "Área de influencia inmediata", "rango_m": 200},
         "geometry": {"type": "Polygon", "coordinates": rect(-CALLE, -CALLE, mitad, alto)}},
        {"type": "Feature", "properties": {"zona": "Zona 2", "nombre": "Área de influencia media", "rango_m": 500},
         "geometry": {"type": "Polygon", "coordinates": rect(mitad, -CALLE, ancho, alto)}},
    ]

    for nombre, feats in (("predios", predios), ("vias", vias), ("zonas", zonas)):
        (DESTINO / f"{nombre}.geojson").write_text(
            json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8")
    print(f"Listo: {len(predios)} predios, {len(vias)} vías y {len(zonas)} zonas de demostración en {DESTINO}")


if __name__ == "__main__":
    main()
