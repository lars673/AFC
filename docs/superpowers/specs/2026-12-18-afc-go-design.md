# AFC Go: Flugkarte und Aufzeichnung (Etappe 1)

Stand 18.12.2026. Auftrag von Lars im Faden «AFC genauer und besser machen», Umsetzung im Faden «AFC Go zum Aufzeichnen bauen».

## Wozu

Piloten sollen AFC vor, während und nach dem Flug in einer App haben: am Start der Check und der Wind, im Flug eine ruhige
Karte wie bei Burnair Go, und nach der Landung liegt der Flug ohne Zutun im Flugbuch (mit Flugfilm, 3D, Rückblick).
Rückmeldung eines Testers: «Burnair Go in AFC wäre geil». Lars: «AFC Go als Spalte oben statt Flugtag, damit man
aufzeichnen und direkt ins Flugbuch laden kann», und die Karte «mit allen Funktionen, genau so gut und smooth».

## Entscheide (von Lars)

- AFC Go ersetzt den Reiter «Flugtag». Startcheck und «Messwerte jetzt» ziehen mit.
- Aufgezeichnet wird in der iPhone-App (Entscheidungskarte 18.12., Option «Aufzeichnen in der iPhone-App»):
  sicher auch mit dunklem Bildschirm, Höhe vom Luftdrucksensor. Kein Aufzeichnen im Browser.
- Flugkarte mit den Burnair-Go-Funktionen, im eigenen AFC-Look (nicht Burnair kopieren).
- Vor der ersten Nutzung der fixe Hinweis aus dem AGB-Faden («AFC Go ist kein Fluginstrument», Wortlaut in
  project memory afc-go), «Verstanden» pro Konto mit Datum gespeichert.
- Nichts geht live ohne Vorschau und OK von Lars (ausserhalb des Update-Plans).

## Ziele Etappe 1

1. Reiter «AFC Go» (Vorbereiten): nächster Startplatz mit Score und Wind jetzt, grosser Knopf «Flug aufzeichnen»,
   Startcheck, Messwerte jetzt, Flüge, die auf dem Handy auf das Hochladen warten.
2. Flugkarte (Vollbild): eigene Position mit Richtung, Spur farbig nach Steigen und Sinken, grosse Zahlen (Höhe, Steigen,
   Tempo, Flugzeit; klein: über Grund, Uhrzeit, Akku), mitführen, Auto-Zoom beim Kreisen, grosse Zoomknöpfe, Kompass.
   Ebenen: Landeplätze mit nötiger Gleitzahl (grün/gelb/rot, Gelände auf der Linie geprüft), Ziel wählen (Liste nach
   Distanz), Lufträume mit Warnung «im Luftraum / Obergrenze / bis zum Rand», Kabel mit Warnung voraus, Messstationen,
   Live-Piloten mit Steigen (OGN), Wind im Flug aus dem Kreisen.
3. iPhone-App (Capacitor 9, lädt die gehostete AFC, eigener Fehlerseite ohne Empfang) mit nativem Rekorder:
   GPS 1 Hz im Hintergrund, Luftdruck (CMAltimeter) für Höhe und Steigen, Start- und Landeerkennung, IGC-Datei wird
   laufend auf das Handy geschrieben (absturzsicher), Hinweis nach der Landung, Akku-Warnung.
4. Nach der Landung: Flug geht automatisch ins Flugbuch (gleiche Auswertung wie IGC-Import), IGC-Datei zusätzlich
   auf dem Server (Download im Flugbuch), Zusammenfassung mit Flugfilm und 3D.
5. Bau und Tests der iPhone-App auf GitHub (macOS), TestFlight sobald Lars das Apple-Konto hat.

## Nicht in Etappe 1 (später, je mit Vorschau)

- Etappe 2: Live-Tracking mit Freunden (Gruppen), Wind vorlesen, Thermik anderer Piloten, Offline-Karten.
- Etappe 3: Luftraum von der Seite (Profil), Ziel per Langdruck, Vario/FANET per Bluetooth, Gleitbereich über Gelände.
- Nicht geplant ohne Auftrag: Burnair-Community (XC-Routen, Paracaching, Wettbewerbe, Challenges), Android-App,
  Push in der App (Web-Push geht im App-WebView nicht, braucht APNs).

## Anti-Ziele

- Ein Flug darf nie verloren gehen (auch nicht bei Absturz der App, ohne Empfang, ohne Login).
- Keine Ablenkung im Flug: wenige, grosse, ruhige Elemente; Beenden nur mit langem Druck.
- Startseite darf nicht langsamer werden: AFC Go lädt seinen Code erst beim Öffnen (go.js, go.css).

## Ansätze (geprüft)

- A, gewählt: Web-Oberfläche (eine Codebasis für App und Browser, testbar hier) + nativer Rekorder in Swift als
  Capacitor-Plugin. Karte, Ebenen und Flugbuch gibt es schon im Web.
- B: Flugkarte nativ (MapKit/SwiftUI). Glatter und offline stärker, aber alle Ebenen doppelt bauen, hier nicht testbar.
- C: Aufzeichnen im Browser. Von Lars verworfen (Bildschirm muss an bleiben).

## Aufbau

- `index.html`: Reiter `go` statt `day`, Bereich `#v-go`.
- `app.js`: `renderGo()` statt `renderDay()` (Vorbereiten-Ansicht, nutzt `stationCards`, `CHECKS`), lädt `go.js` erst beim
  Öffnen der Flugkarte; `flightFromIgc()` aus `importIgc()` herausgelöst, damit Import und AFC Go gleich auswerten.
- `go.js` (Modul, lazy): Flugkarte (eigene Leaflet-Karte, eigene Canvas-Ebene für Spur und Schirm, 60 fps
  interpoliert), Quellen `native` (Plugin), `web` (watchPosition, nur Anzeige), `demo` (IGC abspielen, für Vorschau
  und Tests), Hochladen ausstehender Flüge.
- `lib/go.js` (rein, getestet in `test/go.test.js`): Vario-Farben, Kreisen erkennen, nötige Gleitzahl mit Wind,
  Gelände auf der Gleitlinie, Luftraum am Punkt und Abstand zum Rand, Kabel voraus, Zahlenformat.
- `go.css` (lazy): Flugkarte im AFC-Design (Enzian-Akzent, Instrument Sans Zahlen, Glas-Panel).
- Server: Tabelle `igc_files`, `POST/GET/DELETE /api/logbook/igc/<flugId>` (gzip, max 5 MB), Spalte `users.go_ok`,
  `POST /api/me/go-ok`; Löschen mit Flug und Konto.
- `app-ios/`: Capacitor-9-Projekt (appId `ch.advancedflightcheck.afc`, server.url = gehostete AFC, errorPath =
  `www/index.html` Offline-Rekorder), Plugin `AFCGo` (Swift), `AFCGoCore` (Swift-Paket ohne iOS-Abhängigkeit:
  IGC-Schreiber, Druckhöhe, Vario-Filter, Start/Landung, Dateiablage + Wiederherstellung) mit Tests.
  `.github/workflows/ios.yml`: Tests des Kerns + Simulator-Build bei Änderungen in `app-ios/`, TestFlight per Knopf,
  sobald Secrets da sind. `app-ios` nicht im Docker-Image.

## Plugin-Schnittstelle `AFCGo`

`status()`, `requestPermissions()`, `start({ pilot, glider })`, `stop()`, `track({ since })`, `flights()`,
`igc({ id })`, `markUploaded({ id, flightId })`, `remove({ id })`; Ereignisse `fix`, `phase`, `flight`, `battery`.
Fix: `{ t, lat, lon, alt, gpsAlt, pAlt, vz, gs, trk, acc }` (alt = beste Höhe, vz aus Luftdruck).

## Regeln

- Start: über 15 km/h Grundgeschwindigkeit 10 s lang oder 30 m Höhenänderung mit Bewegung, nicht im Auto
  (Bewegungsart). Landung: 60 s fast still (Tempo < 1,5 m/s, Steigen ±0,3 m/s); Flug wird erst nach 3 min am Boden
  geschlossen (Toplandung und Neustart bleibt ein Flug, später teilbar); Aufnahme stoppt nach 15 min am Boden.
- IGC: B-Sätze 1 Hz mit Druckhöhe (ISA) und GPS-Höhe, Kopf HFALGALTGPS:GEO / HFALPALTPRESSURE:ISA, 60 s vor dem Start.
- Gleitzahl: nötig = Distanz / (Höhe − Landeplatz − 50 m); erreichbar = Schirm-Gleitzahl (Profil, Klasse A–D) mal
  Rückenwind-Faktor; grün ab 1,25-fach Reserve, gelb ab 1,0, rot darunter oder Gelände im Weg (Raster 250 m, 50 m frei).

## Was ich nicht hier prüfen kann

- Swift wird nur auf GitHub (macOS) gebaut und getestet; echtes Verhalten (Hintergrund, Barometer) erst mit TestFlight.
- Echte Flüge: Vorschau mit Demo-Flug (synthetisch über echtem Gelände).
