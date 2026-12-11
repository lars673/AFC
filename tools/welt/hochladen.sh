#!/bin/sh
# Pakete der echten 3D-Welt als Anhänge der GitHub-Freigabe «welt-v1» hochladen (der Server liest sie von dort, siehe lib/welt.js).
# Aufruf: sh tools/welt/hochladen.sh <ordner mit *.afcp und *.v> [repo]
# Braucht gh (angemeldet). Schon vorhandene Anhänge gleicher Grösse werden übersprungen.
set -eu
DIR="$1"; REPO="${2:-lars673/afc}"; TAG=welt-v1
ID=$(gh api "repos/$REPO/releases/tags/$TAG" --jq .id 2>/dev/null || true)
case "$ID" in ""|*[!0-9]*) ID="";; esac
if [ -z "$ID" ]; then
  ID=$(gh api -X POST "repos/$REPO/releases" -f tag_name=$TAG -f name="AFC Welt-Daten v1 (swisstopo)" -F prerelease=true -f make_latest=false \
    -f body="Kacheln der echten 3D-Welt für AFC: Gelände swissALTI3D, Luftbild SWISSIMAGE, Häuser swissBUILDINGS3D, Bäume aus swissSURFACE3D, Linien swissTLM3D, Namen swissNAMES3D. Alle Daten © swisstopo (freie Geodaten des Bundes). Keine App-Version." --jq .id)
fi
gh api "repos/$REPO/releases/$ID/assets?per_page=100&page=1" --jq '.[] | "\(.name) \(.size) \(.id)"' > /tmp/welt-assets.txt
p=2; while :; do n=$(gh api "repos/$REPO/releases/$ID/assets?per_page=100&page=$p" --jq '.[] | "\(.name) \(.size) \(.id)"' | tee -a /tmp/welt-assets.txt | wc -l); [ "$n" -gt 0 ] || break; p=$((p+1)); done
for f in "$DIR"/*.afcp "$DIR"/*.v; do
  b=$(basename "$f"); s=$(wc -c < "$f" | tr -d ' ')
  old=$(grep "^$b " /tmp/welt-assets.txt || true)
  if [ -n "$old" ]; then
    [ "$(echo "$old" | cut -d' ' -f2)" = "$s" ] && continue
    gh api -X DELETE "repos/$REPO/releases/assets/$(echo "$old" | cut -d' ' -f3)" >/dev/null
  fi
  for i in 1 2 3 4; do
    if gh api -X POST "https://uploads.github.com/repos/$REPO/releases/$ID/assets?name=$b" -H "Content-Type: application/octet-stream" --input "$f" --jq .name >/dev/null; then break; fi
    sleep $((i * 5))
  done
  echo "$b $s"
done
