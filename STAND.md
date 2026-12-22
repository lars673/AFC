# Stand (22.12.2026)

- Live: 13.1.1. Auf dem Zweig `claude/project-thread-x35wfe`: 13.2 (Schweiz Stufe 1), noch nicht live, wartet auf Lars' OK.
- 13.2: Wind, Thermik, Wolken, Schnee, Satellit, Stationen und 3D für die ganze Schweiz. Acht Regionen (`lib/regionen.js`), das Handy lädt immer nur eine (`?r=gr`, ohne Angabe `be`). Daten direkt von MeteoSchweiz (`lib/mswind.js`, `lib/feinfeld.js`), dazu alle Windstationen des SLF.
- Der Score bleibt gleich (Open-Meteo, 43 Startplätze). Jeden Morgen und Vorabend rechnet AFC zum Vergleich auch mit MeteoSchweiz direkt (`lib/quelle.js`, Tabelle `ms_pred`, Ergebnis in `/status.json`).
- Umstellen mit `AFC_QUELLE=ms` erst, wenn der Vergleich «bereit» meldet: mindestens 14 Tage und kein zusätzlicher gefährlicher Fall.
- Nur Berner Oberland: Geländewind (OpenFOAM), echte 3D-Welt, eigenes Höhenmodell. Sonst gilt die einfachere Ansicht.
- Als Nächstes: Stufe 2 (13.3) Startplätze vom SHV, ECMWF direkt (AWS), Regionswahl. Stufe 3 (13.4) Föhn- und Biseregeln je Region mit Rückblick-Test.
- Offen vor dem Verkaufsstart im März 2027: schriftliche Zustimmung des SHV für Lufträume und Startplätze.
