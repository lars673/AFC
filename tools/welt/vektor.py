"""
Linien und Namen für die AFC-Welt (beide © swisstopo):
  <out>/linien.v  Bahnen (Luftseilbahn, Gondel, Sessel, Skilift, Materialseil) und Stromleitungen aus swissTLM3D
  <out>/namen.v   Gipfel, Pässe, Orte und Seen aus swissNAMES3D
Beide gzip-gepacktes JSON, Koordinaten LV95 auf 0,1 m gerundet und als Abstand zum Ursprung des Rasters (E0, N0).

Aufruf: python3 -I vektor.py <daten> <out>
"""
import gzip, json, os, sys
import numpy as np, pyogrio, shapely

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv95 import E0, N0, S0, BLATT, ordner_pruefen

BOX = (E0, N0, E0 + S0, N0 + S0)
# Art: Kurzzeichen, Höhe des Seils über Boden an Stütze/Station (m)
BAHN = {'Luftseilbahn': ('L', 14), 'Gondelbahn': ('G', 11), 'Sesselbahn': ('S', 9), 'Skilift': ('K', 5),
        'Transportseil': ('T', 10), 'Lift': ('K', 5)}


def lesen(f, cols, **kw):
    """Wie pyogrio.raw.read, aber die Spalten in der verlangten Reihenfolge (pyogrio liefert die Dateireihenfolge)."""
    meta, _, g, fl = pyogrio.raw.read(f, columns=cols, **kw)
    names = list(meta['fields'])
    return g, [fl[names.index(c)] for c in cols]


def pts(g):
    c = np.asarray(g.coords)
    return [[round(x - E0, 1), round(y - N0, 1), round(z, 1)] for x, y, z in c]


def linien(daten):
    t = os.path.join(daten, 'tlm')
    out = {'bahn': [], 'strom': []}
    g, f = lesen(os.path.join(t, 'swissTLM3D_TLM_UEBRIGE_BAHN.shp'), ['OBJEKTART', 'NAME', 'AUSSER_BET'], bbox=BOX)
    for gg, art, name, aus in zip(shapely.from_wkb(g), f[0], f[1], f[2]):
        if art not in BAHN or gg is None:
            continue
        for part in getattr(gg, 'geoms', [gg]):
            out['bahn'].append({'a': BAHN[art][0], 'h': BAHN[art][1], 'n': name or '', 'x': 1 if aus == 'ja' else 0, 'p': pts(part)})
    g, f = lesen(os.path.join(t, 'swissTLM3D_TLM_LEITUNG.shp'), ['OBJEKTART', 'NETZEBENE'], bbox=BOX)
    for gg, art, ebene in zip(shapely.from_wkb(g), f[0], f[1]):
        if gg is None:
            continue
        hoch = 35 if str(ebene) in ('1', '2', 'Uebertragungsnetz') else 22
        for part in getattr(gg, 'geoms', [gg]):
            out['strom'].append({'h': hoch, 'p': pts(part)})
    return out


# Namen: Gewicht (grösser = wichtiger, zuerst sichtbar)
GIPFEL = {'Alpiner Gipfel': 9, 'Hauptgipfel': 7, 'Gipfel': 4, 'Haupthuegel': 3, 'Felskopf': 2}
PASS = {'Pass': 5, 'Strassenpass': 6}
ORT = {"> 100'000": 10, "50'000 bis 100'000": 9, "10'000 bis 49'999": 8, "2'000 bis 9'999": 7, "1'000 bis 1'999": 6, '100 bis 999': 4, '50 bis 99': 2, '20 bis 49': 1, '< 20': 1, 'k_W': 1}


def namen(daten):
    f = os.path.join(daten, 'names.gpkg')
    out = []
    g, fl = lesen(f, ['name', 'objektart', 'hoehe', 'einwohnerkategorie', 'sprachcode', 'status'], layer='swissnames3d_pkt', bbox=BOX)
    seen = set()
    for gg, name, art, h, ew, typ, st in zip(shapely.from_wkb(g), *fl):
        if not name or (BLATT != 'be' and st != 'offiziell'):
            continue           # andere Regionen: der amtliche Name, in der Sprache des Orts
        if BLATT == 'be' and typ and typ.startswith(('Franz', 'Ital', 'Rumantsch')) and art != 'Ort':
            continue           # im Berner Oberland: deutsche Namen (Orte in der Romandie bleiben)
        k = None
        if art in GIPFEL: k, w = 'g', GIPFEL[art] + (2 if (h or 0) > 3500 else 1 if (h or 0) > 2500 else 0)
        elif art in PASS: k, w = 'p', PASS[art]
        elif art == 'Ort':
            if ORT.get(ew, 1) < 4: continue          # Weiler und Höfe: zu viele
            k, w = 'o', ORT.get(ew, 4)
        elif art == 'Aussichtspunkt': k, w = 'a', 2
        if not k:
            continue
        key = (name, k, round(gg.x / 200), round(gg.y / 200))
        if key in seen:
            continue
        seen.add(key)
        z = gg.z if gg.has_z else (h or 0)
        out.append([k, name, w, round(gg.x - E0, 1), round(gg.y - N0, 1), round(float(z or h or 0), 1)])
    # Seen: Name in die Mitte der Fläche
    g, fl = lesen(f, ['name', 'objektart', 'sprachcode', 'status'], layer='swissnames3d_ply', bbox=BOX)
    for gg, name, art, sp, st in zip(shapely.from_wkb(g), *fl):
        if art != 'See' or not name or gg is None or gg.area < 3e5 or not ((sp or '').startswith('Hochdeutsch') if BLATT == 'be' else st == 'offiziell'):
            continue
        b = gg.bounds
        if b[0] < BOX[0] or b[1] < BOX[1] or b[2] > BOX[2] or b[3] > BOX[3]:
            if BLATT == 'be':
                continue
            gg = shapely.intersection(gg, shapely.box(*BOX))
            if gg.area < 3e5:
                continue
        p = gg.representative_point()
        out.append(['s', name, 8 if gg.area > 5e6 else 5, round(p.x - E0, 1), round(p.y - N0, 1), None])
    out.sort(key=lambda r: -r[2])
    return out


def main():
    daten, out = sys.argv[1], sys.argv[2]
    ordner_pruefen(daten, out)
    L = linien(daten)
    with open(os.path.join(out, 'linien.v'), 'wb') as f:
        f.write(gzip.compress(json.dumps({'e0': E0, 'n0': N0, **L}, separators=(',', ':')).encode(), 9, mtime=0))
    N = namen(daten)
    with open(os.path.join(out, 'namen.v'), 'wb') as f:
        f.write(gzip.compress(json.dumps({'e0': E0, 'n0': N0, 'namen': N}, separators=(',', ':'), ensure_ascii=False).encode(), 9, mtime=0))
    print('Bahnen', len(L['bahn']), 'Leitungen', len(L['strom']), 'Namen', len(N))
    print(os.path.getsize(os.path.join(out, 'linien.v')), os.path.getsize(os.path.join(out, 'namen.v')))


if __name__ == '__main__':
    main()
