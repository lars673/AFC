"""Benötigte swissTLM3D-Ebenen (Shapefile) aus dem grossen ZIP holen, nur diese Teile."""
import os, sys
from fernzip import oeffnen
URL = 'https://data.geo.admin.ch/ch.swisstopo.swisstlm3d/swisstlm3d_2026-02/swisstlm3d_2026-02_2056_5728.shp.zip'
EBENEN = ['TLM_LEITUNG', 'TLM_UEBRIGE_BAHN', 'TLM_STEHENDES_GEWAESSER', 'TLM_VERSORGUNGSBAUTE_PKT']
out = os.path.join(sys.argv[1], 'tlm'); os.makedirs(out, exist_ok=True)
z = oeffnen(URL)
for i in z.infolist():
    base = os.path.basename(i.filename.replace('\\', '/'))
    stem = os.path.splitext(base)[0].replace('swissTLM3D_', '')
    if stem in EBENEN:
        p = os.path.join(out, base)
        if not os.path.exists(p):
            with open(p, 'wb') as f: f.write(z.read(i))
        print(base, os.path.getsize(p))
