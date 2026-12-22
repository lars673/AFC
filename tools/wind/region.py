#!/usr/bin/env python3
"""Geländewind (WindNinja Impuls-Modus mit OpenFOAM 11) für die Startplätze ausserhalb des bisherigen Gebiets.

  python3 region.py liste <shv.json>                 Kacheln von rund 22 x 18 km, die alle übrigen Startplätze mit 3 km Rand abdecken
  python3 region.py hoehe <kachel> <dem.tif>         Höhenmodell 100 m: swissALTI3D, jenseits der Grenze Copernicus DEM (weich angeschlossen)
  python3 region.py rechne <ordner mit dem.tif>      16 Richtungen im Container (Dockerfile), rund 5 Minuten je Richtung mit 4 Kernen
  python3 region.py pack <kachel> <ordner> <ziel>    16 Richtungen als Faktor und Ablenkung in eine Datei <kachel>.wn (gzip)

Eine Kachel heisst nach ihrer Südwestecke in Hundertstelgrad, z. B. 4638_0718. Format .wn: 4 Byte Kopflänge, Kopf als JSON,
dann je Richtung nx*ny Bytes Faktor (Wert/64) und nx*ny Bytes Ablenkung (Int8, Grad), Zeile 0 = Süden, wie wn/wind.bin.
Die Startplätze des SHV kommen erst beim Lauf dazu und stehen nicht im Repo; ausgegeben werden nur Kachelnamen.
"""
import gzip, json, math, os, struct, subprocess, sys, tempfile
import numpy as np

H, B, RAND = 0.16, 0.29, 3.0                       # Grösse in Grad, Mindestabstand eines Startplatzes vom Rand (km)
DLA, DLO = 0.0009, 0.0013                          # Raster wie wn/meta.json
HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HIER, '..'))


def ecke(k):
    a, b = k.split('_')
    return int(a) / 100, int(b) / 100


def innen(la0, lo0, la, lo):
    return min(la - la0, la0 + H - la) * 111.32, min(lo - lo0, lo0 + B - lo) * 111.32 * math.cos(math.radians(la))


def liste(pfad):
    alt = json.load(open(os.path.join(HIER, '..', '..', 'wn', 'meta.json')))['foam']
    P = [(f['geometry']['coordinates'][1], f['geometry']['coordinates'][0]) for f in json.load(open(pfad))['features']
         if f['geometry']['type'] == 'Point' and f['properties'].get('Type') == 'launch']
    schon = lambda p: any(min(p[0] - a, c - p[0]) * 111.32 > 1.5 and min(p[1] - b, d - p[1]) * 76.5 > 1.5 for a, b, c, d in alt)
    P = np.array([p for p in P if not schon(p)])
    LA, LO = np.meshgrid(np.arange(4570, 4790, 2) / 100, np.arange(580, 1060, 3) / 100, indexing='ij')
    kand = np.stack([LA.ravel(), LO.ravel()], 1)
    dla = np.minimum(P[None, :, 0] - kand[:, None, 0], kand[:, None, 0] + H - P[None, :, 0]) * 111.32
    dlo = np.minimum(P[None, :, 1] - kand[:, None, 1], kand[:, None, 1] + B - P[None, :, 1]) * 111.32 * np.cos(np.radians(P[None, :, 0]))
    d = np.minimum(dla, dlo); drin = d > RAND
    rest = np.ones(len(P), bool); out = []
    while rest.any():
        n = (drin & rest).sum(1)
        best = np.flatnonzero(n == n.max())
        k = best[np.argmax([d[i][drin[i] & rest].min() for i in best])]       # gleich viele Plätze: die mit dem grössten Rand
        if not n[k]:
            raise SystemExit(f'{rest.sum()} Plätze nicht abgedeckt')
        out.append('%04d_%04d' % (round(kand[k][0] * 100), round(kand[k][1] * 100))); rest &= ~drin[k]
    return out


def hoehe(k, ziel):
    os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
    os.environ.setdefault('GDAL_HTTP_MAX_RETRY', '6'); os.environ.setdefault('GDAL_HTTP_RETRY_DELAY', '3')
    import re, urllib.request
    from concurrent.futures import ThreadPoolExecutor
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin
    from rasterio.vrt import WarpedVRT
    from rasterio.warp import transform_bounds
    from scipy.ndimage import distance_transform_edt, gaussian_filter
    la0, lo0 = ecke(k)
    w, s, e, n = transform_bounds('EPSG:4326', 'EPSG:32632', lo0, la0, lo0 + B, la0 + H, densify_pts=21)
    R = 100.0; w, s, e, n = math.floor(w / R) * R, math.floor(s / R) * R, math.ceil(e / R) * R, math.ceil(n / R) * R
    nx, ny, tr = int((e - w) / R), int((n - s) / R), from_origin(w, n, R, R)

    def lesen(url, res):
        for i in range(5):
            try:
                with rasterio.open('/vsicurl/' + url) as d, WarpedVRT(d, crs='EPSG:32632', transform=tr, width=nx, height=ny, resampling=res) as v:
                    a = v.read(1, masked=True).filled(np.nan).astype(np.float32)
                    a[a < 100] = np.nan                       # ausserhalb der Datei liefert GDAL 0; so tief liegt hier nichts
                    return a
            except rasterio.errors.RasterioIOError as x:
                if '404' in str(x) or i == 4:
                    if '404' in str(x): return None
                    raise
    # swissALTI3D 2 m: neuester Jahrgang je Kilometer
    best, q = {}, f'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items?limit=100&bbox={lo0 - .02},{la0 - .02},{lo0 + B + .02},{la0 + H + .02}'
    while q:
        j = json.load(urllib.request.urlopen(q, timeout=60))
        for f in j['features']:
            m = re.search(r'_(\d{4})_(\d{4}-\d{4})', f['id'])
            for a in f['assets'].values():
                if m and a['href'].endswith('_2_2056_5728.tif') and best.get(m[2], ('0',))[0] < m[1]:
                    best[m[2]] = (m[1], a['href'])
        q = next((l['href'] for l in j.get('links', []) if l['rel'] == 'next'), None)
    CH = np.full((ny, nx), np.nan, np.float32); S = np.zeros((ny, nx), np.float32); G = np.zeros((ny, nx), np.float32)
    with ThreadPoolExecutor(16) as ex:
        for a in ex.map(lambda u: lesen(u[1], Resampling.average), best.values()):
            m = np.isfinite(a); S[m] += a[m]; G[m] += 1
    CH = np.where(G > 0, S / np.maximum(G, 1), np.nan)
    C = np.full((ny, nx), np.nan, np.float32)
    for la in {math.floor(la0 - .02), math.floor(la0 + H + .02)}:
        for lo in {math.floor(lo0 - .02), math.floor(lo0 + B + .02)}:
            nm = f'Copernicus_DSM_COG_10_N{la:02d}_00_E{lo:03d}_00_DEM'
            a = lesen(f'https://copernicus-dem-30m.s3.amazonaws.com/{nm}/{nm}.tif', Resampling.average)
            if a is not None:
                C = np.where(np.isfinite(a), a, C)
    D = CH - C; m = np.isfinite(D) & (np.abs(D) < 80)
    if m.any():                                      # Unterschied am Rand übernehmen und auf rund 1,5 km ausklingen lassen
        d, idx = distance_transform_edt(~m, return_indices=True)
        g = gaussian_filter(np.where(m, D, 0), 1.5) / np.maximum(gaussian_filter(m.astype(np.float32), 1.5), 1e-3)
        C = C + g[tuple(idx)] * np.exp(-d * R / 1500.0)
    Z = np.where(np.isfinite(CH), CH, C)
    if not np.isfinite(Z).all():
        raise SystemExit('Lücke im Höhenmodell')
    with rasterio.open(ziel, 'w', driver='GTiff', width=nx, height=ny, count=1, dtype='float32', crs='EPSG:32632', transform=tr, nodata=-9999) as d:
        d.write(Z.astype(np.float32), 1)
    print(f'{k}: {nx} x {ny} Zellen, {Z.min():.0f} bis {Z.max():.0f} m, {np.isfinite(CH).mean():.0%} swissALTI3D')


def unplausibel(asc, speed):
    """OpenFOAM kann «fertig» melden und trotzdem davonlaufen (22.12.2026: 2 von 1088 Richtungen, überall das Vielfache des Winds)."""
    with open(asc) as f:
        leer = [float(f.readline().split()[1]) for _ in range(6)][5]
        a = np.loadtxt(f)
    a = a[a != leer] / speed
    if not a.size or not np.isfinite(a).all(): return 'keine gültigen Werte'
    m, h = float(np.median(a)), float((a > 2.5).mean())         # üblich: Median 0,31 bis 0,92, höchstens 0,7 % über dem 2,5-Fachen
    return None if 0.2 < m < 1.3 and h < 0.03 else f'unplausibel: Median {m:.2f}, {h:.0%} über dem 2,5-Fachen'


def rechne(ordner):
    import shutil, time
    import windninja as W
    K = os.cpu_count() or 4; schlecht = []
    # Bricht OpenFOAM ab oder läuft es davon, hilft meist eine andere Aufteilung, sonst 1 Grad daneben (weit unter der Genauigkeit
    # des Modells), zuletzt ein gröberes Netz. Was half, steht im Protokoll.
    k2 = max(2, K // 2)
    for d in W.DIRS:
        ziel = os.path.join(ordner, W.name(d) + '_vel.asc')
        for netz, n, dreh in (('fine', K, 0), ('fine', k2, 0), ('fine', 1, 0), ('fine', k2, 1), ('fine', k2, -1), ('medium', k2, 0), ('medium', 1, 0)):
            if os.path.exists(ziel): break
            t = time.time(); arb = tempfile.mkdtemp(dir=ordner); shutil.copy(os.path.join(ordner, 'dem.tif'), arb)
            r = subprocess.run(['WindNinja_cli', '--num_threads', str(n), '--elevation_file', 'dem.tif', '--momentum_flag', 'true', '--mesh_choice', netz,
                                '--initialization_method', 'domainAverageInitialization', '--input_speed', str(W.SPEED), '--input_speed_units', 'kph',
                                '--input_direction', f'{(d + dreh) % 360:g}', '--input_wind_height', '10', '--units_input_wind_height', 'm', '--output_wind_height', '10',
                                '--units_output_wind_height', 'm', '--vegetation', 'grass', '--write_ascii_output', 'true', '--ascii_out_resolution', '100',
                                '--units_ascii_out_resolution', 'm', '--output_speed_units', 'kph', '--time_zone', 'Europe/Zurich'],
                               cwd=arb, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            for art in ('vel', 'ang'):
                L = [f for f in os.listdir(arb) if f.endswith(f'_{art}.asc')]
                if L and r.returncode == 0: shutil.move(os.path.join(arb, L[0]), os.path.join(ordner, W.name(d) + f'_{art}.asc'))
            shutil.rmtree(arb, ignore_errors=True)
            grund = os.path.exists(ziel) and unplausibel(ziel, W.SPEED)
            if grund:
                for art in ('vel', 'ang'): os.remove(os.path.join(ordner, W.name(d) + f'_{art}.asc'))
                print(grund, flush=True)
            print(f'{d:5.1f} Grad{f" ({dreh:+d})" if dreh else ""}, {netz}, {n} Kerne: {"gut" if os.path.exists(ziel) else "abgebrochen"} ({time.time() - t:.0f} s)', flush=True)
            if not os.path.exists(ziel): print(r.stdout[-600:], flush=True)
        if not os.path.exists(ziel): schlecht.append(d)
    if schlecht: raise SystemExit(f'Richtungen ohne Ergebnis: {schlecht}')


def pack(k, ordner, ziel):
    import windninja as W
    la0, lo0 = ecke(k)
    g = dict(la0=la0, lo0=lo0, dla=DLA, dlo=DLO, nx=int(B / DLO) + 1, ny=int(H / DLA) + 1); N = g['nx'] * g['ny']
    out = np.zeros(len(W.DIRS) * 2 * N, np.uint8)
    with tempfile.TemporaryDirectory() as tmp:
        for i, d in enumerate(W.DIRS):
            c, s = W.comps(ordner, d, g, tmp)
            ok = np.isfinite(c) & np.isfinite(s)
            out[i * 2 * N:i * 2 * N + N] = np.clip(np.round(np.where(ok, np.hypot(c, s), 1.0) * W.FSCALE), 0, 255).astype(np.uint8).ravel()
            out[i * 2 * N + N:(i + 1) * 2 * N] = np.clip(np.round(np.where(ok, np.degrees(np.arctan2(s, c)), 0.0)), -127, 127).astype(np.int8).view(np.uint8).ravel()
    kopf = json.dumps(dict(g, dirs=len(W.DIRS), speed=W.SPEED, fScale=W.FSCALE, src='WindNinja Impuls-Modus (OpenFOAM), swissALTI3D und Copernicus DEM 100 m')).encode()
    os.makedirs(ziel, exist_ok=True)
    with open(os.path.join(ziel, k + '.wn'), 'wb') as f:
        f.write(gzip.compress(struct.pack('<I', len(kopf)) + kopf + out.tobytes(), 9, mtime=0))
    print(k, 'gepackt', os.path.getsize(os.path.join(ziel, k + '.wn')) // 1024, 'KB')


if __name__ == '__main__':
    a = sys.argv
    if a[1] == 'liste': print(json.dumps(liste(a[2])))
    elif a[1] == 'hoehe': hoehe(a[2], a[3])
    elif a[1] == 'rechne': rechne(a[2])
    else: pack(*a[2:5])
