#!/usr/bin/env python3
"""Setzt im Kopf der Höhenkacheln (.h) die Bits für vorhandene Zusätze: Bit 0 Häuser (.b, Stufe 9), Bit 1 Bäume (.t, Stufe 10).
So fragt das Handy nur nach Dateien, die es wirklich gibt. Aufruf: python3 flaggen.py <out>"""
import gzip, os, sys

def setzen(out, z, ext, bit):
    n = 0
    d = os.path.join(out, str(z))
    if not os.path.isdir(d):
        return 0
    for x in os.listdir(d):
        for f in os.listdir(os.path.join(d, x)):
            if not f.endswith('.h'):
                continue
            p = os.path.join(d, x, f)
            hat = os.path.exists(p[:-2] + '.' + ext)
            b = bytearray(gzip.decompress(open(p, 'rb').read()))
            alt = b[5]
            b[5] = (b[5] | bit) if hat else (b[5] & ~bit & 0xFF)
            if b[5] != alt:
                open(p, 'wb').write(gzip.compress(bytes(b), 9, mtime=0))
            n += hat
    return n

if __name__ == '__main__':
    out = sys.argv[1]
    print('Häuser', setzen(out, 9, 'b', 1), 'Bäume', setzen(out, 10, 't', 2))
