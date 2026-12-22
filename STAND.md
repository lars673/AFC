# Stand (22.12.2026)

- Live: 13.3 (Schweiz Stufe 2) seit 22.12.2026 mit Lars' OK (main und feature gleich).
- 13.3: 345 Startplätze und 210 Landeplätze des SHV (`lib/shvplaetze.js`, `app-plaetze.js`, `/api/plaetze`, `/api/platz`), Prognose je Platz direkt von MeteoSchweiz, Regionswahl und Suche. Neue Plätze zeigen «Score in Prüfung». Bis der SHV zustimmt, sieht sie nur der Admin. Danach `AFC_PLAETZE=1` für alle.
- ECMWF (`lib/ecmwf.js`) und Wettervarianten (`fetchEnsMs`) kommen direkt von der Quelle, zählen aber nur im Vergleich mit.
- Der Score bleibt gleich (Open-Meteo, 43 Startplätze). Jeden Morgen und Vorabend rechnet AFC zum Vergleich auch ganz ohne Open-Meteo (`lib/quelle.js`, Tabelle `ms_pred`, Ergebnis in `/status.json`).
- Umstellen mit `AFC_QUELLE=ms` erst, wenn der Vergleich «bereit» meldet: mindestens 14 Tage und kein zusätzlicher gefährlicher Fall.
- Nur Berner Oberland: Geländewind (OpenFOAM), echte 3D-Welt, eigenes Höhenmodell. Sonst gilt die einfachere Ansicht.
- Als Nächstes: Stufe 3 (13.4) Föhn-, Bise- und Talwindregeln je Region mit Rückblick-Test, dann Score je Region freigeben.
- Offen vor dem Verkaufsstart im März 2027: schriftliche Zustimmung des SHV für Lufträume und Startplätze.
