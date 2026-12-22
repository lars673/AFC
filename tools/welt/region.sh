#!/bin/sh
# Eine Region der echten 3D-Welt ganz bauen: Quelldaten holen, Kacheln, Häuser, Bäume, Pakete.
# Aufruf: AFC_WELT_BLATT=zentral sh tools/welt/region.sh <daten> <out> <pakete> [prozesse]
# AFC_WELT_TEIL=2/4 baut nur den zweiten von vier Teilen; die Pakete aller Teile zusammen ergeben das Blatt.
# Fertiges wird übersprungen: nach einem Abbruch einfach nochmals starten. Läuft auch bei GitHub (.github/workflows/welt.yml).
set -eu
: "${AFC_WELT_BLATT:?Region fehlt, z. B. AFC_WELT_BLATT=zentral}"
REPO=$(cd "$(dirname "$0")/../.." && pwd); D=$1; O=$2; Z=$3; P=${4:-10}
W="$REPO/tools/welt"; mkdir -p "$D" "$O" "$Z"
D=$(cd "$D" && pwd); O=$(cd "$O" && pwd); Z=$(cd "$Z" && pwd)
export AFC_WELT_PLAETZE="$D/shv.json"
holen() { [ -s "$1" ] || { curl -sSf --retry 5 -o "$1.tmp" "$2" && mv "$1.tmp" "$1"; }; }
schritt() { echo "== $1 ($(date +%H:%M))"; }
schritt Quelldaten
holen "$D/shv.json" https://airspace.shv-fsvl.ch/api/v2/geojson/flyingsites
holen "$D/names.gpkg" https://data.geo.admin.ch/ch.swisstopo.swissnames3d/swissnames3d_2026/swissnames3d_2026_2056.gpkg
cd "$W"
[ -e "$D/surf05.json" ] || python3 stac.py "$D"
[ -e "$D/tlm/fertig" ] || { python3 tlm_laden.py "$D" && touch "$D/tlm/fertig"; }
python3 seen.py "$D"
schritt Hintergrund; python3 ausland.py "$D"
case "${AFC_WELT_TEIL:-1/1}" in 1/*) python3 vektor.py "$D" "$O" ;; esac   # Linien und Namen nur einmal je Blatt
schritt Kacheln; python3 bauen.py "$REPO" "$D" "$O" --prozesse "$P"
schritt Haeuser; python3 gebaeude.py "$REPO" "$D" "$O" --prozesse 4
schritt Baeume; python3 baeume.py "$REPO" "$D" "$O" --prozesse 6
python3 flaggen.py "$O"
schritt Pakete; python3 packen.py "$O" "$Z"
schritt fertig
