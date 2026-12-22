"""Seeflächen aus swissTLM3D (Uferlinien 'See' minus 'Seeinsel') als Polygone im Gebiet, zwischengespeichert."""
import os, pickle
import numpy as np, pyogrio, shapely
from shapely.ops import polygonize, unary_union
from lv95 import E0, N0, S0

def seen(daten):
    cache = os.path.join(daten, 'seen.pkl')
    if os.path.exists(cache):
        return pickle.load(open(cache, 'rb'))
    f = os.path.join(daten, 'tlm', 'swissTLM3D_TLM_STEHENDES_GEWAESSER.shp')
    _, _, geo, fields = pyogrio.raw.read(f, columns=['OBJEKTART'])   # ohne Ausschnitt: grosse Seen liegen nur teilweise im Blatt, brauchen aber die ganze Uferlinie
    g = shapely.from_wkb(geo)
    see = [x for x, a in zip(g, fields[0]) if a == 'See']
    ins = [x for x, a in zip(g, fields[0]) if a == 'Seeinsel']
    flaech = list(polygonize(see))
    inseln = list(polygonize(ins))
    from shapely import box
    blatt = box(E0 - 2000, N0 - 2000, E0 + S0 + 2000, N0 + S0 + 2000)
    flaech = [f for f in flaech if f.intersects(blatt)]
    inseln = [f for f in inseln if f.intersects(blatt)]
    wasser = unary_union(flaech)
    if inseln:
        wasser = wasser.difference(unary_union(inseln))
    wasser = shapely.force_2d(wasser)
    pickle.dump(wasser, open(cache, 'wb'))
    return wasser

if __name__ == '__main__':
    import sys
    w = seen(sys.argv[1])
    print(w.geom_type, round(w.area / 1e6, 1), 'km2', len(getattr(w, 'geoms', [w])))
    big = sorted(getattr(w, 'geoms', [w]), key=lambda p: -p.area)[:5]
    for p in big: print(round(p.area / 1e6, 2), p.representative_point())
