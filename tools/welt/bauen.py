"""
AFC-Welt: Kacheln mit Detailstufen aus swisstopo-Daten bauen (SWISSIMAGE 10 cm, swissALTI3D 0,5 m und 2 m).

Je Kachel (Stufe z, Spalte x, Zeile y im LV95-Raster aus lv95.py) entstehen zwei Dateien:
  <out>/<z>/<x>/<y>.h     Höhen: 67 x 67 Punkte (64 x 64 Felder plus ein Rand rundherum), siehe schreibe_h()
  <out>/<z>/<x>/<y>.webp  Luftbild: 256 x 256 Pixel, die Randpixel liegen genau auf dem Kachelrand

Aufruf:  python3 -I bauen.py <repo> <daten> <out> [--nur z4x,z4y] [--stufen 6-11] [--prozesse 4]
"""
import argparse, gzip, io, json, math, os, struct, sys, time
from collections import OrderedDict

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv95 import E0, N0, S0, ZMAX, size, bounds, ordner_pruefen
import zonen
import seen as seen_mod

from arbeit import verteilen      # zuerst: setzt die Zeitgrenzen für GDAL
os.environ.setdefault('GDAL_HTTP_MULTIRANGE', 'YES')
os.environ.setdefault('GDAL_HTTP_MERGE_CONSECUTIVE_RANGES', 'YES')
os.environ.setdefault('VSI_CACHE', 'TRUE')
import rasterio
from rasterio.enums import Resampling

NV = 64          # Felder je Kachelseite
NB = NV + 3      # Punkte mit Rand: -1 .. 65
IMG = 256        # Bildgrösse
WEBP_Q = 80

# Auflösung der Quellen je Stufe: (Luftbild m/Pixel, Höhenquelle, Höhen m/Pixel)
QUELLE = {11: (0.2, 'alti05', 1.0), 10: (0.4, 'alti2', 2.0), 9: (0.8, 'alti2', 4.0), 8: (1.6, 'alti2', 8.0),
          7: (3.2, 'alti2', 16.0), 6: (8.0, 'alti2', 25.0)}


class Quellen:
    """Liest 1-km-Kacheln (COG) in einer gewünschten Auflösung und hält die zuletzt gebrauchten im Speicher (höchstens MEM Byte)."""
    MEM = 700_000_000

    def __init__(self, daten, ausland=True):
        self.url = {k: json.load(open(os.path.join(daten, k + '.json'))) for k in ('dop10', 'alti2', 'alti05')}
        self.mem = OrderedDict(); self.gross = 0
        # Hintergrund jenseits der Grenze (ausland.py), falls es ihn für dieses Blatt gibt
        ab, ah = os.path.join(daten, 'aus_bild.npy'), os.path.join(daten, 'aus_hoehe.npy')
        self.aus = (np.load(ab, mmap_mode='r'), np.load(ah, mmap_mode='r')) if ausland and os.path.exists(ab) and os.path.exists(ah) else None

    def hintergrund(self, art, ke, kn, res):
        """Ausschnitt eines km-Quadrats aus dem Hintergrund, in der gewünschten Auflösung."""
        k0, m0, nk = int(E0 // 1000), int(N0 // 1000), int(S0 // 1000) + 1
        i, j = m0 + nk - 1 - kn, ke - k0
        if not self.aus or not (0 <= i < nk and 0 <= j < nk):
            return None
        a = self.aus[0] if art == 'dop10' else self.aus[1]
        r = 10.0 if art == 'dop10' else 25.0
        q, n = int(1000 / r), int(round(1000 / res))
        # mit einem Pixel Rand lesen, damit benachbarte Quadrate ohne Kante aneinanderschliessen
        ii = np.clip(np.arange(i * q - 2, (i + 1) * q + 2), 0, nk * q - 1); jj = np.clip(np.arange(j * q - 2, (j + 1) * q + 2), 0, nk * q - 1)
        w = np.asarray(a[..., ii[0]:ii[-1] + 1, :][..., jj[0]:jj[-1] + 1]).astype(np.float32)
        w = np.pad(w, [(0, 0)] * (w.ndim - 2) + [(int((ii == ii[0]).sum()) - 1, int((ii == ii[-1]).sum()) - 1), (int((jj == jj[0]).sum()) - 1, int((jj == jj[-1]).sum()) - 1)], mode='edge')
        f = q / n; k = (np.arange(n) + 0.5) * f - 0.5 + 2
        R, C = np.meshgrid(k, k, indexing='ij')
        if art != 'dop10':
            return map_coordinates(w, [R, C], order=1, mode='nearest').astype(np.float32)
        return np.stack([map_coordinates(b, [R, C], order=1, mode='nearest') for b in w]).round().clip(0, 255).astype(np.uint8)

    def leeren(self):
        self.mem.clear(); self.gross = 0

    def km(self, art, ke, kn, res):
        key = (art, ke, kn, res)
        if key in self.mem:
            self.mem.move_to_end(key)
            return self.mem[key]
        u = self.url[art].get(f'{ke}-{kn}')
        n = int(round(1000 / res))
        arr = None
        if u:
            for versuch in range(5):
                try:
                    with rasterio.open('/vsicurl/' + u) as d:
                        if art == 'dop10':
                            arr = d.read([1, 2, 3], out_shape=(3, n, n), resampling=Resampling.average)
                        else:
                            a = d.read(1, out_shape=(n, n), resampling=Resampling.average, masked=True)
                            arr = a.filled(np.nan).astype(np.float32)
                    break
                except Exception as e:  # Netz wackelt: nochmals
                    if versuch == 4:
                        print('FEHLER', art, ke, kn, e, file=sys.stderr)
                    time.sleep(2 + versuch * 3)
        if self.aus:
            if arr is None:
                arr = self.hintergrund(art, ke, kn, res)
            else:                                             # Grenzquadrat: Lücken im Schweizer Bild auffüllen
                leer = np.isnan(arr) if art != 'dop10' else (arr.max(axis=0) <= 1) | (arr.min(axis=0) >= 254)
                if art == 'dop10' and leer.any():             # nur zusammenhängende Flächen am Rand, nicht einzelne weisse oder schwarze Pixel
                    from scipy.ndimage import binary_opening, binary_dilation
                    leer = binary_dilation(binary_opening(leer, iterations=max(1, int(6 / res))), iterations=max(2, int(8 / res))) & (binary_dilation(leer, iterations=2))
                if leer.any():
                    h = self.hintergrund(art, ke, kn, res)
                    if h is not None:
                        arr = np.where(leer, h, arr)
        self.mem[key] = arr
        self.gross += 0 if arr is None else arr.nbytes
        while self.gross > self.MEM:
            alt = self.mem.popitem(last=False)[1]
            self.gross -= 0 if alt is None else alt.nbytes
        return arr

    def fenster(self, art, res, ea, na, eb, nb):
        """Zusammengesetztes Bild/Raster für [ea,eb] x [na,nb]; Ergebnis (array, e_links, n_oben)."""
        k0, k1 = int(math.floor(ea / 1000)), int(math.floor((eb - 1e-6) / 1000))
        m0, m1 = int(math.floor(na / 1000)), int(math.floor((nb - 1e-6) / 1000))
        n = int(round(1000 / res))
        cols, rows = (k1 - k0 + 1) * n, (m1 - m0 + 1) * n
        if art == 'dop10':
            can = np.full((3, rows, cols), 128, np.uint8)
        else:
            can = np.full((rows, cols), np.nan, np.float32)
        for ke in range(k0, k1 + 1):
            for kn in range(m0, m1 + 1):
                a = self.km(art, ke, kn, res)
                if a is None:
                    continue
                r0, c0 = (m1 - kn) * n, (ke - k0) * n
                if art == 'dop10':
                    can[:, r0:r0 + n, c0:c0 + n] = a
                else:
                    can[r0:r0 + n, c0:c0 + n] = a
        return can, k0 * 1000.0, (m1 + 1) * 1000.0


def hoehen_fuellen(a):
    """Lücken (NaN) mit dem Mittel der Nachbarn füllen, notfalls 0."""
    if not np.isnan(a).any():
        return a
    from scipy.ndimage import distance_transform_edt
    m = np.isnan(a)
    if m.all():
        return np.zeros_like(a)
    idx = distance_transform_edt(m, return_distances=False, return_indices=True)
    return a[tuple(idx)]


def kachel_hoehen(Q, z, x, y, art, res):
    e0, n0, e1, n1 = bounds(z, x, y)
    d = (e1 - e0) / NV
    m = 2 * d + 2 * res
    can, ce, cn = Q.fenster(art, res, e0 - m, n0 - m, e1 + m, n1 + m)
    can = hoehen_fuellen(can)
    i = np.arange(-1, NV + 2)
    E = e0 + i * d
    N = n1 - i * d                       # Zeile 0 = Norden (oben), wie im Bild
    cc = (E - ce) / res - 0.5
    rr = (cn - N) / res - 0.5
    R, C = np.meshgrid(rr, cc, indexing='ij')
    return map_coordinates(can, [R, C], order=1, mode='nearest').astype(np.float32)


_WASSER = None


def wasser_init(daten):
    global _WASSER
    if _WASSER is None:
        import shapely
        w = seen_mod.seen(daten)
        polys = list(getattr(w, 'geoms', [w]))
        _WASSER = (shapely.STRtree(polys), polys)
    return _WASSER


def wassermaske(daten, z, x, y):
    """Seefläche als Alpha (160 Wasser, 255 Land), weich am Ufer; None, wenn kein Wasser in der Kachel."""
    import shapely
    from rasterio import features
    from rasterio.transform import from_bounds
    tree, polys = wasser_init(daten)
    e0, n0, e1, n1 = bounds(z, x, y)
    p = (e1 - e0) / (IMG - 1)
    box = shapely.box(e0 - p / 2, n0 - p / 2, e1 + p / 2, n1 + p / 2)
    hit = [polys[i] for i in tree.query(box, predicate='intersects')]
    if not hit:
        return None
    clip = [shapely.clip_by_rect(g, e0 - p, n0 - p, e1 + p, n1 + p) for g in hit]
    k = 4
    tr = from_bounds(e0 - p / 2, n0 - p / 2, e1 + p / 2, n1 + p / 2, IMG * k, IMG * k)
    m = features.rasterize([(g, 1) for g in clip if not g.is_empty], out_shape=(IMG * k, IMG * k), transform=tr, fill=0, dtype='uint8')
    if not m.any():
        return None
    a = m.reshape(IMG, k, IMG, k).mean(axis=(1, 3))
    return Image.fromarray((255 - a * 95).round().astype(np.uint8), 'L')   # Wasser 160, Land 255 (nie 0: Farbe bleibt erhalten)


def speichern(im, daten, z, x, y, path):
    a = wassermaske(daten, z, x, y)
    if a is not None:
        im = im.convert('RGBA'); im.putalpha(a)
    im.save(path + '.tmp', 'WEBP', quality=WEBP_Q, method=6, alpha_quality=90, exact=True)
    os.replace(path + '.tmp', path)                        # erst ganz fertig unter dem richtigen Namen: ein Abbruch hinterlässt nichts Halbes


def kachel_bild(Q, z, x, y, res):
    e0, n0, e1, n1 = bounds(z, x, y)
    p = (e1 - e0) / (IMG - 1)
    m = p + 2 * res
    can, ce, cn = Q.fenster('dop10', res, e0 - m, n0 - m, e1 + m, n1 + m)
    im = Image.fromarray(np.moveaxis(can, 0, 2))
    box = ((e0 - p / 2 - ce) / res, (cn - (n1 + p / 2)) / res, (e1 + p / 2 - ce) / res, (cn - (n0 - p / 2)) / res)
    return im.resize((IMG, IMG), Image.LANCZOS, box=box)


def schreibe_h(path, h, kinder):
    """
    Format .h (gzip): 'AFH1', u8 Kinder-Maske (Bit 0 SW, 1 SO, 2 NW, 3 NO), u8 0, u16 0,
    f32 min, f32 max (m), dann 67*67 int16: erster Wert dm absolut, sonst Differenz in dm zum linken Nachbarn
    (am Zeilenanfang zum Punkt darüber). Zeile 0 ist Norden.
    Über 3276,7 m passt der erste Wert nicht in int16 und bleibt auf 32767: decodeH in welt.js stellt ihn aus min im Kopf wieder her.
    """
    q = np.round(h * 10).astype(np.int64)
    dlt = np.empty_like(q)
    dlt[:, 1:] = q[:, 1:] - q[:, :-1]
    dlt[0, 0] = q[0, 0]
    dlt[1:, 0] = q[1:, 0] - q[:-1, 0]
    dlt = np.clip(dlt, -32768, 32767).astype('<i2')
    inner = h[1:-1, 1:-1]
    head = b'AFH1' + struct.pack('<BBHff', kinder, 0, 0, float(inner.min()), float(inner.max()))
    with open(path + '.tmp', 'wb') as f:
        f.write(gzip.compress(head + dlt.tobytes(), 9, mtime=0))
    os.replace(path + '.tmp', path)


def kinder_maske(K, z, x, y):
    if z >= ZMAX:
        return 0
    s = K.get(z + 1, set())
    b = 0
    for bit, (dx, dy) in enumerate(((0, 0), (1, 0), (0, 1), (1, 1))):
        if (2 * x + dx, 2 * y + dy) in s:
            b |= 1 << bit
    return b


def ziel(out, z, x, y, ext):
    d = os.path.join(out, str(z), str(x))
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, f'{y}.{ext}')


def block(args):
    """Alle Kacheln einer Stufe (6..11) in einem 8-km-Block (Stufe 4)."""
    bx, by, z, tiles, masken, daten, out = args
    Q = Quellen(daten)
    ires, hart, hres = QUELLE[z]
    n, s = 0, size(z)
    # km-Quadrat um km-Quadrat, damit die grossen Bilder nur kurz im Speicher bleiben
    for (x, y) in sorted(tiles, key=lambda t: (int(t[0] * s // 1000), int(t[1] * s // 1000), t)):
        hp, ip = ziel(out, z, x, y, 'h'), ziel(out, z, x, y, 'webp')
        if os.path.exists(hp) and os.path.exists(ip):
            continue
        schreibe_h(hp, kachel_hoehen(Q, z, x, y, hart, hres), masken[x, y])
        speichern(kachel_bild(Q, z, x, y, ires), daten, z, x, y, ip)
        n += 1
    return bx, by, z, n


# ---- grobe Stufen 0..5 aus einem Gesamtbild (10 m) und Gesamt-Höhenraster (25 m)
GRES_I, GRES_H = 10.0, 25.0


def gesamt(daten, cache):
    pi, ph = os.path.join(cache, 'gesamt_bild.npy'), os.path.join(cache, 'gesamt_hoehe.npy')
    if os.path.exists(pi) and os.path.exists(ph):
        return np.load(pi, mmap_mode='r'), np.load(ph)
    Q = Quellen(daten)
    nk = int(S0 // 1000) + 1
    ni, nh = int(1000 / GRES_I), int(1000 / GRES_H)
    bild = np.full((3, nk * ni, nk * ni), 128, np.uint8)
    hoehe = np.full((nk * nh, nk * nh), np.nan, np.float32)
    k0, m0 = int(E0 // 1000), int(N0 // 1000)
    jobs = [(ke, kn) for ke in range(k0, k0 + nk) for kn in range(m0, m0 + nk)]
    from concurrent.futures import ThreadPoolExecutor

    def eins(j):
        ke, kn = j
        return ke, kn, Q.km('dop10', ke, kn, GRES_I), Q.km('alti2', ke, kn, GRES_H)

    t = time.time()
    with ThreadPoolExecutor(12) as ex:
        for i, (ke, kn, a, h) in enumerate(ex.map(eins, jobs)):
            Q.leeren()
            r = (m0 + nk - 1 - kn)
            c = ke - k0
            if a is not None:
                bild[:, r * ni:(r + 1) * ni, c * ni:(c + 1) * ni] = a
            if h is not None:
                hoehe[r * nh:(r + 1) * nh, c * nh:(c + 1) * nh] = h
            if i % 1000 == 0:
                print('gesamt', i, len(jobs), f'{time.time() - t:.0f}s', file=sys.stderr)
    hoehe = hoehen_fuellen(hoehe)
    np.save(pi, bild); np.save(ph, hoehe)
    return bild, hoehe


def grob(daten, out, cache, K):
    bild, hoehe = gesamt(daten, cache)
    nk = int(S0 // 1000) + 1
    # Das Gesamtbild beginnt auf dem vollen Kilometer westlich und südlich vom Ursprung des Blattes (siehe gesamt())
    links = E0 // 1000 * 1000
    top = N0 // 1000 * 1000 + nk * 1000            # Nordkante des Gesamtbildes
    PAD = 64   # Rand (Randkacheln reichen einen halben Pixel über das Gesamtbild hinaus)
    full = Image.fromarray(np.pad(np.moveaxis(np.asarray(bild), 0, 2), ((PAD, PAD), (PAD, PAD), (0, 0)), mode='edge'))
    for z in range(0, 6):
        for (x, y) in sorted(K[z]):
            e0, n0, e1, n1 = bounds(z, x, y)
            d = (e1 - e0) / NV
            i = np.arange(-1, NV + 2)
            R, C = np.meshgrid((top - (n1 - i * d)) / GRES_H - 0.5, (e0 + i * d - links) / GRES_H - 0.5, indexing='ij')
            h = map_coordinates(hoehe, [R, C], order=1, mode='nearest').astype(np.float32)
            schreibe_h(ziel(out, z, x, y, 'h'), h, kinder_maske(K, z, x, y))
            p = (e1 - e0) / (IMG - 1)
            box = ((e0 - p / 2 - links) / GRES_I + PAD, (top - (n1 + p / 2)) / GRES_I + PAD, (e1 + p / 2 - links) / GRES_I + PAD, (top - (n0 - p / 2)) / GRES_I + PAD)
            speichern(full.resize((IMG, IMG), Image.LANCZOS, box=box), daten, z, x, y, ziel(out, z, x, y, 'webp'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('repo'); ap.add_argument('daten'); ap.add_argument('out')
    ap.add_argument('--nur', help='nur einen 8-km-Block: bx,by')
    ap.add_argument('--stufen', default='0-11')
    ap.add_argument('--prozesse', type=int, default=4)
    a = ap.parse_args()
    lo, hi = map(int, a.stufen.split('-'))
    stufen = list(range(lo, hi + 1))
    ordner_pruefen(a.daten, a.out)
    K = zonen.kacheln(a.repo)
    json.dump({'e0': E0, 'n0': N0, 's0': S0, 'zmax': ZMAX, 'nv': NV, 'img': IMG}, open(os.path.join(a.out, 'welt.json'), 'w'))
    if lo <= 5 and not a.nur and zonen.teil()[0] == 1:
        grob(a.daten, a.out, a.daten, K)
    blocks = sorted(zonen.bloecke(K))
    if a.nur:
        blocks = [tuple(map(int, a.nur.split(',')))]
    t = time.time()
    jobs, offen, neu = [], {}, {}
    for z in reversed([z for z in stufen if z >= 6]):          # die langen Stufen zuerst, so sind am Schluss alle Prozesse beschäftigt
        je = {}
        for (x, y) in K[z]:
            je.setdefault((x >> (z - 4), y >> (z - 4)), []).append((x, y))
        for b in blocks:
            if b in je:
                jobs.append((*b, z, je[b], {t: kinder_maske(K, z, *t) for t in je[b]}, a.daten, a.out)); offen[b] = offen.get(b, 0) + 1
    for i, (bx, by, z, n) in enumerate(verteilen(block, jobs, a.prozesse, 3000)):
        b = (bx, by); offen[b] -= 1; neu[b] = neu.get(b, 0) + n
        print(f'Stufe {z} in {bx},{by}: {n}  ({i + 1}/{len(jobs)}, {time.time() - t:.0f}s)', flush=True)
        if not offen[b]:
            print(f'block {bx},{by}: {neu[b]} Kacheln', flush=True)


if __name__ == '__main__':
    main()
