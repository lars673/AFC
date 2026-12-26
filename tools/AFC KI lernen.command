#!/bin/bash
# Wetter-KI: lernen und blind prüfen (ECMWF, ICON-D2 und ICON-CH1), Bericht öffnen. Dauert mehrere Stunden (jeder Testmonat wird neu gelernt).
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR" || exit 1
NODE="$(command -v node || true)"
for c in /opt/homebrew/bin/node /usr/local/bin/node; do [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"; done
[ -d data/ki/prognosen/ecmwf_ifs ] && caffeinate -i "$NODE" --max-old-space-size=8000 tools/ki/lernen.mjs --rollend --modell ecmwf_ifs
caffeinate -i "$NODE" --max-old-space-size=8000 tools/ki/lernen.mjs --rollend --modell icon_d2
caffeinate -i "$NODE" --max-old-space-size=8000 tools/ki/lernen.mjs --rollend --modell meteoswiss_icon_ch1
open "$(ls -t data/ki/bericht-*.txt | head -1)"
read -r -p "Enter zum Schliessen"
