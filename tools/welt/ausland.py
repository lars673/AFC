#!/usr/bin/env python3
"""
Hintergrund jenseits der Landesgrenze: SWISSIMAGE und swissALTI3D hören dort auf, der Blick aus dem Cockpit nicht.
  <daten>/aus_bild.npy   Luftbild 10 m (3 x N x N, uint8): Sentinel-2, Median mehrerer fast wolkenfreier Sommerbilder,
                         Farben an SWISSIMAGE angeglichen. Enthält veränderte Copernicus-Sentinel-Daten (freie Lizenz).
  <daten>/aus_hoehe.npy  Höhen 25 m (float32): Copernicus DEM GLO-30 (© DLR/Airbus, freie Lizenz mit Quellenangabe),
                         am Rand sanft an swissALTI3D angeschlossen.
N deckt das ganze Blatt (AFC_WELT_BLATT) ab. Zeile 0 ist Norden. Ganze Kilometer wie in bauen.py.

Aufruf: AFC_WELT_BLATT=vs python3 -I ausland.py <daten>
"""
import json, math, os, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
os.environ.setdefault('CPL_VSIL_CURL_ALLOWED_EXTENSIONS', '.tif')
os.environ.setdefault('GDAL_HTTP_MAX_RETRY', '6')
os.environ.setdefault('GDAL_HTTP_RETRY_DELAY', '3')
os.environ.setdefault('GDAL_CACHEMAX', '512')
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from lv95 import E0, N0, S0, lv95_to_wgs, ordner_pruefen

K0, M0, NK = int(E0 // 1000), int(N0 // 1000), int(S0 // 1000) + 1     # km-Raster wie gesamt() in bauen.py
S2 = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com'
DEM = 'https://copernicus-dem-30m.s3.amazonaws.com'
RI, RH = 10.0, 25.0
JAHRE, MONATE, SZENEN, MAXWOLKEN = (2025, 2024, 2023), (7, 8, 9), 7, 6.0


def holen(url):
    for i in range(6):
        r = subprocess.run(['curl', '-sf', '-m', '60', url], capture_output=True)
        if r.returncode == 0:
            return r.stdout
        if r.returncode == 22:
            return None
        time.sleep(2 + 2 * i)
    raise RuntimeError('nicht erreichbar: ' + url)


def ecken():
    P = [lv95_to_wgs(E0 + i * S0 / 4, N0 + j * S0 / 4) for i in range(5) for j in range(5)]
    return min(p[0] for p in P), min(p[1] for p in P), max(p[0] for p in P), max(p[1] for p in P)


def mgrs_kacheln():
    """MGRS-Kacheln (100 km), die das Blatt berühren."""
    from rasterio.warp import transform_bounds
    out = []
    for zone, band_spalten in ((31, 'FGH'), (32, 'KLMNPQ')):
        b = transform_bounds('EPSG:2056', f'EPSG:326{zone}', E0, N0, E0 + S0, N0 + S0, densify_pts=21)
        for c in band_spalten:
            x0 = (('ABCDEFGH' if zone == 31 else 'JKLMNPQR').index(c) + 1) * 100000 - (0 if zone == 32 or zone == 31 else 0)
            # Reihen: Zone 31 (ungerade) A = 0, Zone 32 (gerade) F = 0; Band T = 4 427 .. 5 316 km
            for i in range(40, 56):
                r = 'ABCDEFGHJKLMNPQRSTUV'[(i + (0 if zone % 2 else 5)) % 20]
                y0 = i * 100000
                if x0 < b[2] and x0 + 109800 > b[0] and y0 - 9800 < b[3] and y0 + 100000 > b[1]:
                    out.append((zone, 'T', c + r))
    return out


def szenen(kachel):
    """Die am wenigsten bewölkten Sommerbilder einer MGRS-Kachel."""
    z, b, q = kachel
    L = []
    for j in JAHRE:
        for m in MONATE:
            x = holen(f'{S2}/?list-type=2&prefix=sentinel-s2-l2a-cogs/{z}/{b}/{q}/{j}/{m}/&delimiter=/')
            L += re.findall(r'<Prefix>(sentinel-s2-l2a-cogs/[^<]+/)</Prefix></CommonPrefixes>', x.decode()) if x else []

    def meta(p):
        n = p.rstrip('/').split('/')[-1]
        d = holen(f'{S2}/{p}{n}.json')
        if not d:
            return None
        e = json.loads(d)['properties']
        nd = e.get('s2:nodata_pixel_percentage', 0) or 0
        return e.get('eo:cloud_cover', 100), nd, f'{S2}/{p}TCI.tif'
    with ThreadPoolExecutor(12) as ex:
        M = [m for m in ex.map(meta, L) if m]
    M.sort(key=lambda m: m[0] + m[1] * 0.1)
    voll = [m for m in M if m[0] <= MAXWOLKEN]
    return [u for _, _, u in (voll if len(voll) >= 4 else M)[:SZENEN]]


def lesen(url, tr, w, h, crs_bands, res):
    for i in range(4):
        try:
            with rasterio.open('/vsicurl/' + url) as d, WarpedVRT(d, crs='EPSG:2056', transform=tr, width=w, height=h, resampling=res, src_nodata=0 if crs_bands == 3 else None) as v:
                return v.read(list(range(1, crs_bands + 1)))
        except rasterio.errors.RasterioIOError as e:
            if '404' in str(e):
                return None
            if i == 3:
                print('FEHLER', url, e, file=sys.stderr)
                return None
            time.sleep(3 + 3 * i)


def _block(arg):
    """40-Prozent-Wert je Pixel aus allen Szenen eines Blocks: etwas unter dem Median, denn Wolkenreste sind hell."""
    i, j, B, S = arg
    n = int(1000 / RI)
    hk, wk = min(B, NK - i), min(B, NK - j)
    tr = from_origin((K0 + j) * 1000.0, (M0 + NK - i) * 1000.0, RI, RI)
    L = [a for a in (lesen(u, tr, wk * n, hk * n, 3, Resampling.bilinear) for u in S) if a is not None and a.any()]
    if not L:
        return i, j, None
    A = np.stack(L).astype(np.int16)
    da = A.max(axis=1, keepdims=True) > 0
    A = np.sort(np.where(da, A, 999), axis=0)                   # fehlende ans Ende
    k = np.maximum(np.round((da.sum(axis=0) - 1) * 0.4), 0).astype(np.int64)
    m = np.take_along_axis(A, np.broadcast_to(k[None], (1,) + A.shape[1:]), axis=0)[0]
    return i, j, np.where(m >= 999, 90, m).astype(np.uint8)


def bild(daten, fehlt):
    """Median der Szenen, nur in den km-Quadraten ohne SWISSIMAGE (plus ein Teil im Inland für den Farbabgleich)."""
    ziel = os.path.join(daten, 'aus_bild.npy')
    if os.path.exists(ziel):
        return
    n = int(1000 / RI)
    out = np.lib.format.open_memmap(ziel + '.tmp', mode='w+', dtype=np.uint8, shape=(3, NK * n, NK * n))
    kach = mgrs_kacheln()
    with ThreadPoolExecutor(4) as ex:
        S = [u for L in ex.map(szenen, kach) for u in L]
    print(len(kach), 'MGRS-Kacheln', len(S), 'Bilder', flush=True)
    B = 12                                                 # Block von 12 km Seite
    jobs = [(i, j) for i in range(0, NK, B) for j in range(0, NK, B) if fehlt[i:i + B, j:j + B].any()]

    t = time.time()
    with Pool(8) as ex:
        for k, (i, j, m) in enumerate(ex.imap_unordered(_block, [(a, b, B, S) for a, b in jobs])):
            if m is not None:
                out[:, i * n:i * n + m.shape[1], j * n:j * n + m.shape[2]] = m
            if k % 10 == 0:
                print('Bild', k, len(jobs), f'{time.time() - t:.0f}s', flush=True)
    out.flush()
    os.replace(ziel + '.tmp', ziel)


def farben(daten, fehlt):
    """Farben je Kanal (Verteilung) an SWISSIMAGE angleichen, gemessen an km-Quadraten dicht an der Grenze."""
    marke = os.path.join(daten, 'aus_farbe.json')
    if os.path.exists(marke):
        return
    from bauen import Quellen
    from scipy.ndimage import binary_dilation
    n = int(1000 / RI)
    out = np.load(os.path.join(daten, 'aus_bild.npy'), mmap_mode='r+')
    nah = binary_dilation(fehlt, iterations=3) & ~fehlt
    P = np.argwhere(nah)
    P = P[np.random.default_rng(1).permutation(len(P))[:160]]
    Q = Quellen(daten, ausland=False)

    def paar(p):
        i, j = p
        a = Q.km('dop10', K0 + j, M0 + NK - 1 - i, RI)
        b = np.asarray(out[:, i * n:(i + 1) * n, j * n:(j + 1) * n])
        return None if a is None or b.max() == 0 else (a.reshape(3, -1)[:, ::17], b.reshape(3, -1)[:, ::17])
    with ThreadPoolExecutor(12) as ex:
        L = [x for x in ex.map(paar, P) if x]
    a = np.concatenate([x[0] for x in L], axis=1).astype(float); b = np.concatenate([x[1] for x in L], axis=1).astype(float)
    ok = (a.min(axis=0) > 5) & (a.max(axis=0) < 250) & (b.max(axis=0) < 250); a, b = a[:, ok], b[:, ok]
    F = []
    q = np.linspace(0.5, 99.5, 100)
    for k in range(3):                                          # gleiche Verteilung je Kanal: dunkler Wald, heller Fels und Schnee passen zusammen
        x, y = np.percentile(b[k], q), np.percentile(a[k], q)
        x = np.concatenate([[0], x, [255]]); y = np.concatenate([[y[0] * 0.8], y, [min(y[-1] + 5, 245)]])   # Schnee nicht heller als in SWISSIMAGE
        x = np.maximum.accumulate(x + np.arange(len(x)) * 1e-6)
        lut = np.interp(np.arange(256), x, y).round().astype(np.uint8); F.append(lut[::16].tolist())
        for r in range(0, out.shape[1], 1000):
            out[k, r:r + 1000] = lut[out[k, r:r + 1000]]
    out.flush()
    json.dump(F, open(marke, 'w'))
    print('Farben', len(L), F, flush=True)


def hoehe(daten, fehlt):
    ziel = os.path.join(daten, 'aus_hoehe.npy')
    if os.path.exists(ziel):
        return
    from bauen import Quellen
    from scipy.ndimage import distance_transform_edt, gaussian_filter
    n = int(1000 / RH); N = NK * n
    tr = from_origin(K0 * 1000.0, (M0 + NK) * 1000.0, RH, RH)
    H = np.full((N, N), np.nan, np.float32)
    la0, lo0, la1, lo1 = ecken()
    for la in range(math.floor(la0), math.floor(la1) + 1):
        for lo in range(math.floor(lo0), math.floor(lo1) + 1):
            nm = f'Copernicus_DSM_COG_10_N{la:02d}_00_E{lo:03d}_00_DEM'
            a = lesen(f'{DEM}/{nm}/{nm}.tif', tr, N, N, 1, Resampling.bilinear)
            if a is not None:
                a = a[0]; m = np.isfinite(a) & (a > 1); H[m] = a[m]
    # Anschluss: Unterschied zu swissALTI3D am Rand übernehmen und auf rund 1,5 km ausklingen lassen
    Q = Quellen(daten, ausland=False)
    C = np.full((N, N), np.nan, np.float32)
    from scipy.ndimage import binary_dilation
    P = np.argwhere(binary_dilation(fehlt, iterations=2) & ~fehlt)

    def eins(p):
        i, j = p
        return i, j, Q.km('alti2', K0 + j, M0 + NK - 1 - i, RH)
    with ThreadPoolExecutor(12) as ex:
        for i, j, a in ex.map(eins, P):
            if a is not None:
                C[i * n:(i + 1) * n, j * n:(j + 1) * n] = a
    D = C - H; m = np.isfinite(D) & (np.abs(D) < 80)
    print('Unterschied zu swissALTI3D am Rand:', np.percentile(D[m], [5, 50, 95]).round(1), flush=True)
    d, idx = distance_transform_edt(~m, return_indices=True)
    k = gaussian_filter(np.where(m, D, 0), 3) / np.maximum(gaussian_filter(m.astype(np.float32), 3), 1e-3)
    H += np.where(m, 0, k[tuple(idx)] * np.exp(-d * RH / 1500.0)).astype(np.float32)
    np.save(ziel, H)


def main():
    daten = sys.argv[1]
    ordner_pruefen(daten)
    da = json.load(open(os.path.join(daten, 'dop10.json')))
    dh = json.load(open(os.path.join(daten, 'alti2.json')))
    fehlt = np.array([[f'{K0 + j}-{M0 + NK - 1 - i}' not in da or f'{K0 + j}-{M0 + NK - 1 - i}' not in dh for j in range(NK)] for i in range(NK)])
    print('km-Quadrate ohne Schweizer Daten:', int(fehlt.sum()), 'von', fehlt.size, flush=True)
    hoehe(daten, fehlt)
    # auch die Grenzquadrate brauchen Hintergrund: SWISSIMAGE endet dort oft mitten im Quadrat
    from scipy.ndimage import binary_dilation
    f2 = binary_dilation(fehlt, iterations=3)
    bild(daten, f2)
    farben(daten, fehlt)


if __name__ == '__main__':
    main()
