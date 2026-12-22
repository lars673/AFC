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

if __name__ == '__main__':
    K = kacheln(sys.argv[1] if len(sys.argv) > 1 else '../..')
    tot = 0
    for z, k in K.items():
        a = len(k) * size(z) ** 2 / 1e6
        tot += len(k)
        print(z, size(z), len(k), f'{a:.0f} km2')
    print('total', tot)
