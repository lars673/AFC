#!/bin/bash
# Wetter-KI: Messungen (MeteoSchweiz, SLF) und alte Prognosen (Open-Meteo) laden. Jeden Tag einmal starten, bis
# «noch offen: 0» steht. Nimmt höchstens 4000 Open-Meteo-Abrufe pro Tag; der Server auf Railway ist davon nicht betroffen.
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR" || exit 1
NODE="$(command -v node || true)"
for c in /opt/homebrew/bin/node /usr/local/bin/node; do [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"; done
caffeinate -i "$NODE" tools/ki/messungen.mjs && "$NODE" tools/ki/merkmale.mjs && caffeinate -i "$NODE" tools/ki/prognosen.mjs --max "${1:-4000}"
read -r -p "Enter zum Schliessen"
