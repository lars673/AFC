#!/usr/bin/env python3
"""
Einzelkacheln in Pakete (.afcp) für den Server packen: 'basis' (Stufen 0-5) und 'c<x>_<y>' je 4-km-Block (Stufe 5).
Dazu liste.json (Name und Grösse jedes Pakets) für das Kopieren in den Bucket.
Format wie lib/welt.js (buildPack/parseIndex). Dazu linien.v und namen.v unverändert daneben.

Aufruf: python3 -I packen.py <out> <ziel>     (schreibt <ziel>/*.afcp und <ziel>/*.v)
"""
import os, shutil, struct, sys

ARTEN = ['h', 'webp', 'b', 't', 'v']


def pack_of(z, x, y):
    return 'basis' if z <= 5 else f'c{x >> (z - 5)}_{y >> (z - 5)}'


def main(out, ziel):
    os.makedirs(ziel, exist_ok=True)
    packs = {}
    for z in sorted(int(d) for d in os.listdir(out) if d.isdigit()):
        for xs in os.listdir(os.path.join(out, str(z))):
            for f in os.listdir(os.path.join(out, str(z), xs)):
                y, ext = f.split('.', 1)
                if ext not in ARTEN:
                    continue
                x = int(xs); y = int(y)
                packs.setdefault(pack_of(z, x, y), []).append((z, ARTEN.index(ext), x, y, os.path.join(out, str(z), xs, f)))
    total = 0
    for name, L in sorted(packs.items()):
        L.sort()
        head = bytearray(b'AFCP' + struct.pack('<I', len(L)) + b'\0' * (28 * len(L)))
        off = len(head)
        sizes = [os.path.getsize(p) for *_, p in L]
        for i, ((z, a, x, y, p), n) in enumerate(zip(L, sizes)):
            struct.pack_into('<BBHIIIII', head, 8 + 28 * i, z, a, 0, x, y, 0, off, n)
            off += n
        tmp = os.path.join(ziel, name + '.afcp.tmp')
        with open(tmp, 'wb') as f:
            f.write(head)
            for *_, p in L:
                with open(p, 'rb') as g:
                    shutil.copyfileobj(g, f)
        os.replace(tmp, os.path.join(ziel, name + '.afcp'))
        total += off
    for v in ('linien.v', 'namen.v'):
        if os.path.exists(os.path.join(out, v)):
            shutil.copy(os.path.join(out, v), os.path.join(ziel, v))
    import json
    names = sorted(f for f in os.listdir(ziel) if f.endswith('.afcp') or f.endswith('.v'))
    json.dump([{'name': f, 'size': os.path.getsize(os.path.join(ziel, f))} for f in names], open(os.path.join(ziel, 'liste.json'), 'w'))
    print(f'{len(packs)} Pakete, {total / 1e9:.2f} GB')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
