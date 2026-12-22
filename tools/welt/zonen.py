"""Welche Kacheln es pro Stufe gibt: je näher an einem Start- oder Landeplatz, desto feiner."""
import json, math, os, sys
from lv95 import wgs_to_lv95, size, E0, N0, S0, ZMAX, BLATT, BLAETTER

# Abstand zum nächsten Platz (m), bis zu dem eine Stufe aufbereitet wird. z <= 5: ganzes Gebiet.
REICH = {6: 60000, 7: 30000, 8: 16000, 9: 9000, 10: 3500, 11: 900}

def innen(b, p):
    e, n = p[0] - BLAETTER[b][0], p[1] - BLAETTER[b][1]
    return min(e, n, S0 - e, S0 - n)

def blatt_fuer(p):
    """Dieselbe Regel wie blattVon in welt.js: das Blatt, in dem der Ort am weitesten innen liegt."""
    return max((b for b in BLAETTER if b != 'be'), key=lambda b: innen(b, p))

def plaetze(repo):
    s = [(wgs_to_lv95(p['lat'], p['lon']), p['type']) for p in json.load(open(os.path.join(repo, 'lib/sites.json')))['sites']]
    if BLATT == 'be':
        return s
    else:
        # Start- und Landeplätze des SHV (nicht im Repo, die Zustimmung fehlt noch): Datei aus der SHV-Schnittstelle über AFC_WELT_PLAETZE
        P = s if BLATT == 'beo' else []
        for f in json.load(open(os.environ['AFC_WELT_PLAETZE']))['features']:
            if f['geometry']['type'] != 'Point':
                continue
            p = wgs_to_lv95(f['geometry']['coordinates'][1], f['geometry']['coordinates'][0])
            if blatt_fuer(p) == BLATT:
                P.append((p, f['properties'].get('Type')))
        return P

def kacheln(repo):
    P = [p for p, _ in plaetze(repo)]
    out = {}
    for z in range(0, ZMAX + 1):
        s, n = size(z), 1 << z
        r = REICH.get(z)
        keep = set()
        if r is None:
            keep = {(x, y) for x in range(n) for y in range(n)}
        else:
            for (e, nn) in P:
                x0, x1 = int((e - r - E0) // s), int((e + r - E0) // s)
                y0, y1 = int((nn - r - N0) // s), int((nn + r - N0) // s)
                for x in range(max(0, x0), min(n - 1, x1) + 1):
                    for y in range(max(0, y0), min(n - 1, y1) + 1):
                        # kürzester Abstand Punkt-Rechteck
                        cx = min(max(e, E0 + x * s), E0 + (x + 1) * s); cy = min(max(nn, N0 + y * s), N0 + (y + 1) * s)
                        if math.hypot(cx - e, cy - nn) <= r:
                            keep.add((x, y))
        # nur Kacheln, deren Eltern es auch gibt
        if z > 0:
            keep = {(x, y) for (x, y) in keep if (x >> 1, y >> 1) in out[z - 1]}
        out[z] = keep
    return out

def teil():
    """AFC_WELT_TEIL=2/4: nur der zweite von vier etwa gleich grossen Teilen, damit mehrere Rechner gleichzeitig bauen können."""
    i, n = map(int, os.environ.get('AFC_WELT_TEIL', '1/1').split('/'))
    if not 1 <= i <= n:
        raise SystemExit('AFC_WELT_TEIL ungültig')
    return i, n

def bloecke(K):
    """8-km-Blöcke (Stufe 4) dieses Teils: benachbarte Blöcke bleiben beisammen, jeder Block gehört zu genau einem Teil."""
    i, n = teil()
    w = {b: 1 for b in K[4]}
    for z in range(6, ZMAX + 1):
        for (x, y) in K[z]:
            w[x >> (z - 4), y >> (z - 4)] += 1
    summe, tot, out = 0, sum(w.values()), set()
    for b in sorted(w):
        if int((summe + w[b] / 2) * n / tot) == i - 1:
            out.add(b)
        summe += w[b]
    return out

def eigene(K, z, own, rand=0):
    """Kacheln der Stufe z in den eigenen Blöcken, auf Wunsch mit einem Rand aus Nachbarkacheln."""
    s = z - 4
    return {(x, y) for (x, y) in K[z] if any(((x + dx) >> s, (y + dy) >> s) in own for dx in {-rand, 0, rand} for dy in {-rand, 0, rand})}

if __name__ == '__main__':
    K = kacheln(sys.argv[1] if len(sys.argv) > 1 else '../..')
    tot = 0
    for z, k in K.items():
        a = len(k) * size(z) ** 2 / 1e6
        tot += len(k)
        print(z, size(z), len(k), f'{a:.0f} km2')
    print('total', tot)
