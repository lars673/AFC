# Stand (22.12.2026)

- Live: 13.4.3 seit 22.12.2026 mit Lars' OK (main und feature gleich). 13.4.3: App startet sofort aus dem Speicher (`sw.js` Speicher zuerst, neue Version beim nächsten Zurückkommen), kleines Wolkenbild `/api/sat/wolken`, Auftakt-Animation. 13.4.2: Gewitter jetzt aus Radar und Blitzen (EUMETSAT, CC BY 4.0, `lib/gewitter.js`), Warnung in AFC Go, nicht im Score.
- 13.4: 12 Wetterzonen (`lib/wetterzonen.js`), Talwind aus Messungen (`lib/talwind.js`), Score, täglicher Vergleich und Lernen je Platz (`lib/zonenscore.js`). `FREIGEGEBEN` ist leer, also ist noch kein neuer Score sichtbar.
- Rückblick April bis Juni 2026 (Berner Oberland: im Tal 4 von 1365 Gebietstagen gefährlich, auf Starthöhe 0): ohne zusätzliche gefährliche Fälle sind rheintal, zentral, gr, tessin, wallis, west und ost. Auf Starthöhe auffällig: tessinnord, engadin, oberwallis, chablais, jura.
- 13.3: 345 Startplätze und 210 Landeplätze des SHV (`lib/shvplaetze.js`, `app-plaetze.js`, `/api/plaetze`, `/api/platz`), Prognose je Platz direkt von MeteoSchweiz, Regionswahl und Suche. Neue Plätze zeigen «Score in Prüfung». Bis der SHV zustimmt, sieht sie nur der Admin. Danach `AFC_PLAETZE=1` für alle.
- ECMWF und Wettervarianten kommen direkt von der Quelle, zählen aber nur im Vergleich. Der Score bleibt gleich (Open-Meteo, 43 Startplätze). Jeden Morgen und Vorabend rechnet AFC zum Vergleich auch ganz ohne Open-Meteo (`lib/quelle.js`, Tabelle `ms_pred`, Ergebnis in `/status.json`).
- Umstellen mit `AFC_QUELLE=ms` erst, wenn der Vergleich «bereit» meldet: mindestens 14 Tage und kein zusätzlicher gefährlicher Fall.
- Variometer (nur in der iPhone-App sichtbar, noch nicht freigegeben): AFC Go verbindet Variometer über Bluetooth LE (`VarioLink.swift`, `VarioParser.swift`, Knopf «Vario» in `go.js`). Braucht die iPhone-App, also das Apple-Konto, und vor der Freigabe einen Test mit einem echten Gerät.
- Nur Berner Oberland: Geländewind (OpenFOAM), echte 3D-Welt, eigenes Höhenmodell. Sonst gilt die einfachere Ansicht.
- Als Nächstes: zweiter Zeitraum (Herbst 2026) auf dem Mac als unabhängige Prüfung, weil die Regeln am Frühling geschärft wurden. Danach Regionen mit Lars' OK in `FREIGEGEBEN` eintragen.
- Offen vor dem Verkaufsstart im März 2027: schriftliche Zustimmung des SHV für Lufträume und Startplätze.
