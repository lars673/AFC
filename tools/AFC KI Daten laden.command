#!/bin/bash
# Wetter-KI: Messungen (MeteoSchweiz, SLF) und alte Prognosen (Open-Meteo) laden. Einmal starten und das
# Fenster offen lassen, bis «Noch offen: 0» steht (rund 10 Tage; zuklappen ist erlaubt, es lädt danach weiter). Nach einem
# Neustart des Macs einfach nochmals starten. Nimmt höchstens 4000 Open-Meteo-Abrufe pro Tag; der Server auf Railway ist davon nicht betroffen.
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR" || exit 1
NODE="$(command -v node || true)"
for c in /opt/homebrew/bin/node /usr/local/bin/node; do [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"; done
caffeinate -i "$NODE" tools/ki/messungen.mjs && "$NODE" tools/ki/merkmale.mjs && caffeinate -i "$NODE" tools/ki/prognosen.mjs --warten --max "${1:-4000}"
read -r -p "Enter zum Schliessen"
