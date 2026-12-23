#!/bin/bash
# Wetter-KI: lernen und blind prüfen (ICON-CH1 und ICON-D2), Bericht öffnen. Dauert mehrere Stunden (jeder Testmonat wird neu gelernt).
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR" || exit 1
NODE="$(command -v node || true)"
for c in /opt/homebrew/bin/node /usr/local/bin/node; do [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"; done
caffeinate -i "$NODE" --max-old-space-size=8000 tools/ki/lernen.mjs --rollend --modell icon_d2
caffeinate -i "$NODE" --max-old-space-size=8000 tools/ki/lernen.mjs --rollend --modell meteoswiss_icon_ch1
open "$(ls -t data/ki/bericht-*.txt | head -1)"
read -r -p "Enter zum Schliessen"
