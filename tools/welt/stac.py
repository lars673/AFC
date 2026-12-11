"""Liste der 1-km-Kacheln (neuester Jahrgang) einer swisstopo-Sammlung im Gebiet, zwischengespeichert als JSON."""
import json, os, subprocess, sys, re
from lv95 import lv95_to_wgs, E0, N0, S0

API = 'https://data.geo.admin.ch/api/stac/v0.9/collections/{c}/items?limit=100&bbox={b}'

def get(url):
    import time
    for i in range(8):
        try:
            return json.loads(subprocess.check_output(['curl', '-sf', '--retry', '5', '-m', '120', url]))
        except Exception:
            if i == 7: raise
            time.sleep(3 + 4 * i)

def liste(coll, pick, cache):
    """pick(asset_name) -> True für das gewünschte Asset. Ergebnis {'2641-1166': url} mit dem neuesten Jahr."""
    if os.path.exists(cache):
        return json.load(open(cache))
    la0, lo0 = lv95_to_wgs(E0, N0); la1, lo1 = lv95_to_wgs(E0 + S0, N0 + S0)
    la2, lo2 = lv95_to_wgs(E0, N0 + S0); la3, lo3 = lv95_to_wgs(E0 + S0, N0)
    b = f'{min(lo0,lo2)-0.01},{min(la0,la3)-0.01},{max(lo1,lo3)+0.01},{max(la1,la2)+0.01}'
    w, s_, e, n_ = map(float, b.split(','))
    teile = []
    K = 12
    for i in range(K):
        for j in range(K):
            teile.append(f'{w+(e-w)*i/K},{s_+(n_-s_)*j/K},{w+(e-w)*(i+1)/K},{s_+(n_-s_)*(j+1)/K}')
    best = {}
    def teil(bb):
        url, got = API.format(c=coll, b=bb), []
        while url:
            d = get(url)
            got.extend(d['features'])
            url = next((l['href'] for l in d.get('links', []) if l['rel'] == 'next'), None)
        return got
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(16) as ex:
        for i, feats in enumerate(ex.map(teil, teile)):
            for f in feats:
                m = re.search(r'_(\d{4})(?:-\d\d)?_(\d{4}-\d{4})', f['id'])
                if not m: continue
                yr, key = int(m.group(1)), m.group(2)
                for k, a in f['assets'].items():
                    if pick(k) and (key not in best or best[key][0] < yr):
                        best[key] = (yr, a['href'])
            if i % 20 == 0: print(coll, i, len(best), file=sys.stderr, flush=True)
    out = {k: v[1] for k, v in best.items()}
    json.dump(out, open(cache, 'w'))
    return out

if __name__ == '__main__':
    D = sys.argv[1]
    a = liste('ch.swisstopo.swissimage-dop10', lambda k: k.endswith('_0.1_2056.tif'), os.path.join(D, 'dop10.json'))
    print('dop10', len(a))
    h = liste('ch.swisstopo.swissalti3d', lambda k: k.endswith('_2_2056_5728.tif'), os.path.join(D, 'alti2.json'))
    print('alti2', len(h))
    h5 = liste('ch.swisstopo.swissalti3d', lambda k: k.endswith('_0.5_2056_5728.tif'), os.path.join(D, 'alti05.json'))
    print('alti05', len(h5))
    s5 = liste('ch.swisstopo.swisssurface3d-raster', lambda k: k.endswith('_0.5_2056_5728.tif'), os.path.join(D, 'surf05.json'))
    print('surf05', len(s5))
