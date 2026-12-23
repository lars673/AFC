#!/bin/sh
# Eine Region der echten 3D-Welt ganz bauen: Quelldaten holen, Kacheln, Häuser, Bäume, Pakete.
# Aufruf: AFC_WELT_BLATT=zentral sh tools/welt/region.sh <daten> <out> <pakete> [prozesse] [schritt]
# AFC_WELT_TEIL=2/4 baut nur den zweiten von vier Teilen; die Pakete aller Teile zusammen ergeben das Blatt.
# AFC_WELT_STUFEN=0-5 baut nur die groben Stufen (Paket «basis»).
# Fertiges wird übersprungen: nach einem Abbruch einfach nochmals starten. Läuft auch bei GitHub (.github/workflows/welt.yml).
set -eu
: "${AFC_WELT_BLATT:?Region fehlt, z. B. AFC_WELT_BLATT=zentral}"
REPO=$(cd "$(dirname "$0")/../.." && pwd); D=$1; O=$2; Z=$3; P=${4:-6}; NUR=${5:-alles}
W="$REPO/tools/welt"; mkdir -p "$D" "$O" "$Z"
D=$(cd "$D" && pwd); O=$(cd "$O" && pwd); Z=$(cd "$Z" && pwd)
export AFC_WELT_PLAETZE="$D/shv.json"
# Bricht ein Schritt ab (Netz, Speicher), nochmals: Fertiges wird übersprungen
mehrmals() { for i in 1 2 3; do "$@" && return 0; echo "Abbruch bei $* (Versuch $i)"; sleep 20; done; return 1; }
holen() { [ -s "$1" ] || { curl -sSf --retry 5 --connect-timeout 15 --speed-time 30 --speed-limit 5000 -o "$1.tmp" "$2" && mv "$1.tmp" "$1"; }; }
# schritt <name>: wahr, wenn dieser Schritt an der Reihe ist (ohne Angabe alle nacheinander)
schritt() { [ "$NUR" = alles ] || [ "$NUR" = "$1" ] || return 1; echo "== $1 ($(date +%H:%M))"; }
cd "$W"
holen "$D/shv.json" https://airspace.shv-fsvl.ch/api/v2/geojson/flyingsites
if schritt grundlagen; then
  holen "$D/names.gpkg" https://data.geo.admin.ch/ch.swisstopo.swissnames3d/swissnames3d_2026/swissnames3d_2026_2056.gpkg
  [ -e "$D/surf05.json" ] || mehrmals python3 stac.py "$D"
  [ -e "$D/tlm/fertig" ] || { mehrmals python3 tlm_laden.py "$D" && touch "$D/tlm/fertig"; }
  python3 seen.py "$D"
  python3 vektor.py "$D" "$D/v"
fi
if schritt hintergrund; then mehrmals python3 ausland.py "$D"; fi
if schritt kacheln; then mehrmals python3 bauen.py "$REPO" "$D" "$O" --prozesse "$P" --stufen "${AFC_WELT_STUFEN:-0-11}"; fi
if schritt haeuser; then mehrmals python3 gebaeude.py "$REPO" "$D" "$O" --prozesse 4; fi
if schritt baeume; then mehrmals python3 baeume.py "$REPO" "$D" "$O" --prozesse 6; fi
if schritt pakete; then
  case "${AFC_WELT_TEIL:-1/1}" in 1/*) cp "$D"/v/*.v "$O" ;; esac   # Linien und Namen nur einmal je Blatt
  python3 flaggen.py "$O"; python3 packen.py "$O" "$Z"
fi
