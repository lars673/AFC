"""
Einzelbäume aus gemessenen Höhen: Oberflächenmodell swissSURFACE3D Raster minus Geländemodell swissALTI3D (beide © swisstopo,
Laserscanning) ergibt die Höhe der Vegetation; jede Kronenspitze wird ein Baum. Häuser (swissBUILDINGS3D) sind ausgenommen.
Je 128-m-Kachel (Stufe 10) eine Datei <out>/10/<x>/<y>.t

Format .t (gzip): 'AFT1', u32 Anzahl, dann je Baum 12 Byte: u16 x, u16 y (dm ab Kachelecke Südwest, Norden positiv),
  u16 Höhe (cm), u8 Kronenradius (dm), u8 Art (0 Laubbaum, 1 Nadelbaum), u8 r, g, b (Farbe der Krone im Luftbild), u8 0.

Aufruf: python3 -I baeume.py <repo> <daten> <out> [--prozesse 6]
"""
import argparse, gzip, json, math, os, pickle, struct, sys, time
from multiprocessing import Pool
import numpy as np
from scipy.ndimage import gaussian_filter, maximum_filter, binary_dilation

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
os.environ.setdefault('CPL_VSIL_CURL_ALLOWED_EXTENSIONS', '.tif')
os.environ.setdefault('GDAL_HTTP_MAX_RETRY', '6')
os.environ.setdefault('GDAL_HTTP_RETRY_DELAY', '3')
import rasterio
from rasterio.enums import Resampling
from rasterio import features
from rasterio.transform import from_origin
from lv95 import E0, N0, size, bounds
import zonen
from gebaeude import Bilder

ZT = 10
MIN_H = 3.0


def lesen(url, n):
    for i in range(5):
        try:
            with rasterio.open('/vsicurl/' + url) as d:
                a = d.read(1, out_shape=(n, n), resampling=Resampling.average, masked=True)
                return a.filled(np.nan).astype(np.float32)
        except Exception as e:
            if i == 4:
                print('FEHLER', url, e, file=sys.stderr)
            time.sleep(3 + 3 * i)
    return None


def km(args):
    ke, kn, daten, out, tiles, geb = args
    us = json.load(open(os.path.join(daten, 'surf05.json'))).get(f'{ke}-{kn}')
    ua = json.load(open(os.path.join(daten, 'alti05.json'))).get(f'{ke}-{kn}')
    if not us or not ua:
        return {}
    dsm, dtm = lesen(us, 1000), lesen(ua, 1000)
    if dsm is None or dtm is None:
        return {}
    chm = np.nan_to_num(dsm - dtm, nan=0.0)
    chm[chm > 60] = 0
    # Häuser ausnehmen (Grundriss aus den Dreiecken, 2 m Rand)
    if geb:
        tr = from_origin(ke * 1000, kn * 1000 + 1000, 1, 1)
        shapes = []
        for t in geb:
            for tri in t:
                shapes.append(({'type': 'Polygon', 'coordinates': [[tuple(tri[0, :2]), tuple(tri[1, :2]), tuple(tri[2, :2]), tuple(tri[0, :2])]]}, 1))
        if shapes:
            m = features.rasterize(shapes, out_shape=(1000, 1000), transform=tr, fill=0, dtype='uint8', all_touched=True)
            chm[binary_dilation(m > 0, iterations=2)] = 0
    s = gaussian_filter(chm, 0.9)
    pk = (s == maximum_filter(s, size=5)) & (s > MIN_H)
    big = (s == maximum_filter(s, size=9))
    pk &= (s < 16) | big                         # hohe Bäume haben breite Kronen: dort weiter auseinander
    r, c = np.nonzero(pk)
    if not len(r):
        return {}
    E = ke * 1000 + c + 0.5
    N = kn * 1000 + 1000 - r - 0.5
    H = chm[r, c]
    G = dtm[r, c]
    res = {}
    s10 = size(ZT)
    xs = ((E - E0) // s10).astype(int); ys = ((N - N0) // s10).astype(int)
    for i in range(len(E)):
        k = (xs[i], ys[i])
        if k in tiles:
            res.setdefault(k, []).append((E[i], N[i], H[i], G[i]))
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('repo'); ap.add_argument('daten'); ap.add_argument('out')
    ap.add_argument('--prozesse', type=int, default=6)
    ap.add_argument('--bloecke', help='nur km in diesen fertigen z4-Blöcken (Protokoll von bauen.py); schon geschriebene Kacheln bleiben')
    a = ap.parse_args()
    K = zonen.kacheln(a.repo)
    tiles = zonen.eigene(K, ZT, zonen.bloecke(K))
    s10 = size(ZT)
    kms = sorted({(int((E0 + x * s10 + dx) // 1000), int((N0 + y * s10 + dy) // 1000)) for (x, y) in tiles for dx in (0, s10 - 1) for dy in (0, s10 - 1)})
    if a.bloecke:
        import re
        fertig = {tuple(map(int, m.group(1).split(','))) for m in re.finditer(r'block (\d+,\d+):', open(a.bloecke).read())}
        s4 = size(4)
        kms = [(ke, kn) for (ke, kn) in kms if (int((ke * 1000 - E0) // s4), int((kn * 1000 - N0) // s4)) in fertig and (int((ke * 1000 + 999 - E0) // s4), int((kn * 1000 + 999 - N0) // s4)) in fertig]
    print('km', len(kms), flush=True)
    geb = pickle.load(open(os.path.join(a.daten, 'geb_acc.pkl'), 'rb'))
    s9 = size(9)
    # Häuser je km (aus den Stufe-9-Kacheln, die den km berühren)
    def geb_km(ke, kn):
        out = []
        for x in range(int((ke * 1000 - E0) // s9), int((ke * 1000 + 999 - E0) // s9) + 1):
            for y in range(int((kn * 1000 - N0) // s9), int((kn * 1000 + 999 - N0) // s9) + 1):
                for part in geb.get((x, y), []):
                    out.append(part)
        return out
    acc = {}
    t0 = time.time()
    with Pool(a.prozesse) as p:
        jobs = ((ke, kn, a.daten, a.out, tiles, geb_km(ke, kn)) for (ke, kn) in kms)
        for i, res in enumerate(p.imap_unordered(km, jobs, chunksize=2)):
            for k, v in res.items():
                acc.setdefault(k, []).extend(v)
            if i % 50 == 0:
                print(f'{i}/{len(kms)} km, {sum(len(v) for v in acc.values())} Bäume, {time.time() - t0:.0f}s', flush=True)
    B = Bilder(a.out)
    n = 0
    for (x, y), L in sorted(acc.items()):
        A = np.array(L, np.float64)
        e0, n0, _, _ = bounds(ZT, x, y)
        col = B.farbe(A[:, 0], A[:, 1])
        lum = col.astype(np.float32) @ np.array([0.3, 0.55, 0.15], np.float32)
        nadel = ((lum < 62) | (A[:, 3] > 1350)).astype(np.uint8)
        H = A[:, 2]
        rad = np.clip(np.where(nadel == 1, 0.45 + 0.085 * H, 0.9 + 0.13 * H), 0.8, 7.0)
        rec = np.zeros(len(A), dtype=[('x', '<u2'), ('y', '<u2'), ('h', '<u2'), ('r', 'u1'), ('k', 'u1'), ('c', 'u1', 3), ('p', 'u1')])
        rec['x'] = np.clip(np.round((A[:, 0] - e0) * 10), 0, 65535)
        rec['y'] = np.clip(np.round((A[:, 1] - n0) * 10), 0, 65535)
        rec['h'] = np.clip(np.round(H * 100), 0, 65535)
        rec['r'] = np.clip(np.round(rad * 10), 1, 255)
        rec['k'] = nadel
        rec['c'] = col
        d = os.path.join(a.out, str(ZT), str(x)); os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, f'{y}.t'), 'wb') as f:
            f.write(gzip.compress(b'AFT1' + struct.pack('<I', len(rec)) + rec.tobytes(), 9, mtime=0))
        n += len(rec)
    print('Kacheln', len(acc), 'Bäume', n)


if __name__ == '__main__':
    main()
