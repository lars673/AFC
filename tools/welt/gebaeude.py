"""
Häuser in 3D aus swissBUILDINGS3D 3.0 (© swisstopo): je 256-m-Kachel (Stufe 9) eine Datei <out>/9/<x>/<y>.b

Format .b (gzip): 'AFB1', u32 Punkte, u32 Indizes, f32 Grundhöhe (m), u8 Indexbreite (2/4), 3 x u8 0,
  dann je Punkt int16 x, y (dm ab Kachelecke Südwest, Norden positiv), int16 z (dm über Grundhöhe),
  dann je Punkt u8 r, g, b (Dachfarbe aus dem Luftbild an dieser Stelle), dann die Dreiecke (Indizes).
Ein Haus gehört zu der Kachel, in der seine Mitte liegt (nichts wird zerschnitten).

Aufruf: python3 -I gebaeude.py <repo> <daten> <out> [--prozesse 4]
"""
import argparse, gzip, json, os, re, shutil, struct, subprocess, sys, tempfile, time
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from arbeit import verteilen
from lv95 import E0, N0, S0, size, bounds, wgs_to_lv95
import zonen

ZB = 9
API = 'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissbuildings3d_3_0/items?limit=100&bbox={b}'


def blaetter(daten, K):
    """Neueste Ausgabe je Kartenblatt (z.B. 1208-43), das die Stufe-9-Zone berührt."""
    cache = os.path.join(daten, 'geb_blaetter.json')
    if os.path.exists(cache):
        return json.load(open(cache))
    from lv95 import lv95_to_wgs
    la0, lo0 = lv95_to_wgs(E0, N0); la1, lo1 = lv95_to_wgs(E0 + S0, N0 + S0)
    url, best = API.format(b=f'{lo0},{la0},{lo1},{la1}'), {}
    while url:
        d = json.loads(subprocess.check_output(['curl', '-sf', '--retry', '5', url]))
        for f in d['features']:
            m = re.search(r'_(\d{4})_(\d{4}-\d\d)$', f['id'])
            if not m:
                continue
            yr, sheet = int(m.group(1)), m.group(2)
            href = next((a['href'] for k, a in f['assets'].items() if k.endswith('.gdb.zip')), None)
            if href and (sheet not in best or best[sheet][0] < yr):
                best[sheet] = (yr, href, f['bbox'])
        url = next((l['href'] for l in d.get('links', []) if l['rel'] == 'next'), None)
    s9 = size(ZB)
    keep = {}
    for sheet, (yr, href, bb) in best.items():
        e0, n0 = wgs_to_lv95(bb[1], bb[0]); e1, n1 = wgs_to_lv95(bb[3], bb[2])
        xs = range(int((min(e0, e1) - E0) // s9), int((max(e0, e1) - E0) // s9) + 1)
        ys = range(int((min(n0, n1) - N0) // s9), int((max(n0, n1) - N0) // s9) + 1)
        if any((x, y) in K[ZB] for x in xs for y in ys):
            keep[sheet] = href
    json.dump(keep, open(cache, 'w'))
    return keep


NUM = re.compile(r'[-\d.]+')


def blatt(args):
    """Ein Kartenblatt laden und in Dreiecke je Stufe-9-Kachel zerlegen. Ergebnis {(x,y): float64 (n,3,3)}."""
    sheet, href, tiles = args
    tmp = tempfile.mkdtemp(prefix='geb_')
    try:
        z = os.path.join(tmp, 'b.zip')
        for i in range(5):
            if subprocess.call(['curl', '-sf', '--retry', '5', '--connect-timeout', '15', '--speed-time', '30', '--speed-limit', '5000', '-o', z, href]) == 0:
                break
            time.sleep(5)
        subprocess.check_call(['unzip', '-q', '-o', z, '-d', tmp])
        gdb = next(os.path.join(tmp, d) for d in os.listdir(tmp) if d.endswith('.gdb'))
        csvp = os.path.join(tmp, 'b.csv')
        if 'Building_solid' not in subprocess.check_output(['ogrinfo', gdb], text=True, stderr=subprocess.DEVNULL):
            print(f'{sheet}: keine Häuser als Körper', flush=True)       # Blätter im Hochgebirge
            return sheet, {}
        subprocess.check_call(['ogr2ogr', '-f', 'CSV', csvp, gdb, 'Building_solid', '-select', 'OBJEKTART', '-lco', 'GEOMETRY=AS_WKT'],
                              stderr=subprocess.DEVNULL)
        import csv
        csv.field_size_limit(10 ** 9)
        out = {}
        s9 = size(ZB)
        for r in csv.DictReader(open(csvp)):
            w = r['SHAPE']
            if not w.startswith('TIN'):
                continue
            v = np.array(NUM.findall(w[5:]), dtype=np.float64)
            if v.size % 12:
                continue
            t = v.reshape(-1, 4, 3)[:, :3, :]
            # Böden (zeigen nach unten) braucht niemand
            nrm = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
            ln = np.linalg.norm(nrm, axis=1)
            ok = (ln > 1e-6) & ~(nrm[:, 2] < -0.9 * ln)
            t = t[ok]
            if not len(t):
                continue
            c = t.reshape(-1, 3).mean(axis=0)
            key = (int((c[0] - E0) // s9), int((c[1] - N0) // s9))
            if key not in tiles:
                continue
            out.setdefault(key, []).append(t)
        return sheet, {k: np.concatenate(v) for k, v in out.items()}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


class Bilder:
    """Farbe aus den fertigen Luftbild-Kacheln (feinste vorhandene Stufe)."""

    def __init__(self, out):
        self.out = out; self.mem = {}

    def farbe(self, E, N):
        res = np.zeros((len(E), 3), np.uint8)
        todo = np.ones(len(E), bool)
        for z in (11, 10, 9, 8):
            if not todo.any():
                break
            s = size(z)
            xs = ((E - E0) // s).astype(int); ys = ((N - N0) // s).astype(int)
            for (x, y) in set(zip(xs[todo], ys[todo])):
                k = (z, x, y)
                if k not in self.mem:
                    p = os.path.join(self.out, str(z), str(x), f'{y}.webp')
                    self.mem[k] = np.asarray(Image.open(p).convert('RGB')) if os.path.exists(p) else None
                    if len(self.mem) > 400:
                        self.mem.pop(next(iter(self.mem)))
                im = self.mem[k]
                if im is None:
                    continue
                sel = todo & (xs == x) & (ys == y)
                e0, n0, e1, n1 = bounds(z, x, y)
                px = np.clip(np.round((E[sel] - e0) / s * 255), 0, 255).astype(int)
                py = np.clip(np.round((n1 - N[sel]) / s * 255), 0, 255).astype(int)
                res[sel] = im[py, px]
                todo &= ~sel
        return res


def schreiben(out, x, y, tri, B):
    e0, n0, _, _ = bounds(ZB, x, y)
    p = tri.reshape(-1, 3)
    q = np.round(np.column_stack([(p[:, 0] - e0) * 10, (p[:, 1] - n0) * 10, p[:, 2] * 10])).astype(np.int64)
    uq, inv = np.unique(q, axis=0, return_inverse=True)
    base = float(uq[:, 2].min()) / 10
    pos = np.column_stack([uq[:, 0], uq[:, 1], uq[:, 2] - int(round(base * 10))])
    if np.abs(pos).max() > 32767:
        pos = np.clip(pos, -32767, 32767)
    pos = pos.astype('<i2')
    idx = inv.reshape(-1)
    # Dachfarbe: in der Mitte jedes Dachdreiecks (nicht an der Kante, dort liegt oft Schatten oder Boden), je Punkt gemittelt
    T = uq[idx.reshape(-1, 3)].astype(np.float64)
    a, b, c = T[:, 0], T[:, 1], T[:, 2]
    nz = np.cross(b - a, c - a)
    up = np.abs(nz[:, 2]) > 0.5 * np.linalg.norm(nz, axis=1) + 1e-9
    m = (a + b + c) / 3
    cen = m[up]
    acc = np.zeros((len(uq), 3)); cnt = np.zeros(len(uq))
    if len(cen):
        cc = np.zeros((len(cen), 3))
        for dx, dy in ((0, 0), (6, 0), (-6, 0), (0, 6), (0, -6)):        # 5 Punkte um die Mitte (±0,6 m)
            cc += B.farbe(e0 + (cen[:, 0] + dx) / 10.0, n0 + (cen[:, 1] + dy) / 10.0).astype(np.float64)
        cc /= 5
        tri_up = idx.reshape(-1, 3)[up]
        for k in range(3):
            np.add.at(acc, tri_up[:, k], cc); np.add.at(cnt, tri_up[:, k], 1)
    rest = cnt == 0
    if rest.any():
        acc[rest] = B.farbe(e0 + uq[rest, 0] / 10.0, n0 + uq[rest, 1] / 10.0); cnt[rest] = 1
    col = np.clip(np.round(acc / cnt[:, None]), 0, 255).astype(np.uint8)
    # entartete Dreiecke (nach dem Runden zwei gleiche Punkte) weg
    t3 = idx.reshape(-1, 3)
    t3 = t3[(t3[:, 0] != t3[:, 1]) & (t3[:, 1] != t3[:, 2]) & (t3[:, 0] != t3[:, 2])]
    wide = len(uq) > 65535
    ib = t3.astype('<u4' if wide else '<u2').tobytes()
    head = b'AFB1' + struct.pack('<IIfB3x', len(uq), t3.size, base, 4 if wide else 2)
    d = os.path.join(out, str(ZB), str(x)); os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f'{y}.b'), 'wb') as f:
        f.write(gzip.compress(head + pos.tobytes() + col.tobytes() + ib, 9, mtime=0))
    return t3.shape[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('repo'); ap.add_argument('daten'); ap.add_argument('out')
    ap.add_argument('--prozesse', type=int, default=4)
    ap.add_argument('--nur-sammeln', action='store_true')
    ap.add_argument('--neu', action='store_true', help='auch schon geschriebene Kacheln neu schreiben')
    ap.add_argument('--bloecke', help='nur diese z4-Blöcke (Datei mit Zeilen «block bx,by: …», z. B. das Protokoll von bauen.py)')
    a = ap.parse_args()
    K = zonen.kacheln(a.repo)
    own = zonen.bloecke(K)
    K[ZB] = zonen.eigene(K, ZB, own, 1)      # mit Rand: die Bäume am Blockrand müssen auch die Häuser nebenan kennen
    S = blaetter(a.daten, K)
    print('Blätter', len(S), flush=True)
    tiles = K[ZB]
    import pickle
    pk = os.path.join(a.daten, 'geb_acc.pkl')
    if os.path.exists(pk):
        acc = pickle.load(open(pk, 'rb'))
    else:
        acc = {}
        t0 = time.time()
        teile = {}
        for i, (sheet, res) in enumerate(verteilen(blatt, [(s, h, tiles) for s, h in sorted(S.items())], a.prozesse, 1800)):
            teile[sheet] = res
            print(f'{sheet}: {sum(len(v) for v in res.values())} Dreiecke ({i + 1}/{len(S)}, {time.time() - t0:.0f}s)', flush=True)
        for sheet in sorted(teile):                             # feste Reihenfolge: gleiche Eingaben ergeben gleiche Dateien
            for k, v in teile[sheet].items():
                acc.setdefault(k, []).append(v.astype(np.float64))
        pickle.dump(acc, open(pk, 'wb'), protocol=5)
    if a.nur_sammeln:
        return
    B = Bilder(a.out)
    n = 0
    fertig = None
    if a.bloecke:
        fertig = {tuple(map(int, m.group(1).split(','))) for m in re.finditer(r'block (\d+,\d+):', open(a.bloecke).read())}
    for (x, y), parts in sorted(acc.items()):
        if (x >> (ZB - 4), y >> (ZB - 4)) not in own:
            continue
        if fertig is not None and (x >> (ZB - 4), y >> (ZB - 4)) not in fertig:
            continue
        if fertig is not None and not a.neu and os.path.exists(os.path.join(a.out, str(ZB), str(x), f'{y}.b')):
            continue
        n += schreiben(a.out, x, y, np.concatenate(parts), B)
    print('Kacheln', len(acc), 'Dreiecke', n)


if __name__ == '__main__':
    main()
