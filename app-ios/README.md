# AFC iPhone-App (AFC Go)

Die iPhone-App ist eine dünne Hülle um die normale AFC-Web-App
(`https://afc-production-444da80d.up.railway.app`). Dazu kommt das, was nur eine echte App kann:
**AFC Go zeichnet den Flug auf, auch mit dunklem Bildschirm** (GPS im Hintergrund,
Höhe und Steigen aus dem Luftdruck-Sensor). Nach der Landung landet der Flug als
IGC-Datei direkt im Flugbuch.

Gebaut wird die App auf einem Mac von GitHub. Auf deinem Mac brauchst du kein Xcode.

## Was wo liegt

| Ordner | Inhalt |
|---|---|
| `AFCGoCore/` | Rekorder-Kern ohne iPhone-Teile: IGC-Datei, Druckhöhe, Vario, Start- und Landeerkennung, Ablage. Mit Tests (`swift test`). |
| `ios/App/App/GoRecorder.swift` | Aufnahme auf dem iPhone: Standort, Luftdruck, Bewegung (Auto oder zu Fuss), Benachrichtigungen, Akku. |
| `ios/App/App/VarioLink.swift` | Variometer über Bluetooth LE: suchen, verbinden, von selbst wieder verbinden. Die Sätze liest `VarioParser` in `AFCGoCore`. |
| `ios/App/App/AFCGoPlugin.swift` | Verbindung zur Web-App (`Capacitor.Plugins.AFCGo`), wird von `go.js` benutzt. |
| `www/index.html` | Ersatzseite ohne Empfang: Aufnahme starten und stoppen, Höhe, Steigen, Tempo, Flugzeit. |
| `capacitor.config.json` | Adresse der Web-App, App-Name, Bundle-ID `ch.advancedflightcheck.afc`. |

## Einmal einrichten, damit die App auf dein iPhone kommt (TestFlight)

Das machst du nur einmal. Danach baut GitHub jede neue Version auf Knopfdruck.

1. **Apple Developer Program** beitreten, als Einzelperson: App «Apple Developer» auf
   dem iPhone › Konto › Jetzt registrieren. Apple verlangt eine Jahresgebühr
   (der Betrag steht im Anmeldeformular). Die Freischaltung kann bis zu zwei Tage dauern.
2. **Bundle-ID anlegen:** developer.apple.com › Account › Certificates, IDs & Profiles ›
   Identifiers › «+» › App IDs › App › Weiter.
   Description: `AFC`, Bundle ID «Explicit»: `ch.advancedflightcheck.afc`.
   Keine Häkchen bei den Capabilities nötig › Continue › Register.
3. **App in App Store Connect anlegen:** appstoreconnect.apple.com › Apps › «+» › Neue App.
   Plattform iOS, Name `AFC Advanced Flight Check` (der Name muss im ganzen App Store
   frei sein, ändern geht später noch), Primäre Sprache Deutsch,
   Bundle-ID `ch.advancedflightcheck.afc`, SKU `afc`, Zugriff «Vollständiger Zugriff».
4. **API-Schlüssel für GitHub:** App Store Connect › Benutzer und Zugriff › Integrationen ›
   App Store Connect API › Team-Schlüssel. Falls dort «Zugriff anfordern» steht, das zuerst
   anklicken und bestätigen. Dann «+»: Name `GitHub`, Zugriff **Admin**
   (nur damit kann GitHub die App für dich signieren) › Generieren.
   Lade die Datei `AuthKey_….p8` herunter (geht nur einmal!) und notiere die
   **Schlüssel-ID** (in der Tabelle) und die **Aussteller-ID** (Issuer ID, über der Tabelle).
5. **Team-ID:** developer.apple.com › Account › Membership details › Team ID (10 Zeichen).
6. **Vier Secrets in GitHub eintragen:** github.com/lars673/afc › Settings ›
   Secrets and variables › Actions › New repository secret. Je einmal:

   | Name | Wert |
   |---|---|
   | `ASC_KEY_ID` | Schlüssel-ID aus Schritt 4 |
   | `ASC_ISSUER_ID` | Aussteller-ID aus Schritt 4 |
   | `ASC_KEY_P8` | ganzer Inhalt der `.p8`-Datei (mit TextEdit öffnen, alles kopieren, auch die Zeilen `-----BEGIN PRIVATE KEY-----` und `-----END PRIVATE KEY-----`) |
   | `APPLE_TEAM_ID` | Team-ID aus Schritt 5 |

   Die Secrets sieht niemand, auch nicht in den Protokollen. Sie werden nur benutzt,
   wenn du das Hochladen von Hand startest.
7. **App bauen und hochladen:** github.com/lars673/afc › Actions › «iPhone-App» ›
   Run workflow › Branch wählen (Claude sagt dir welchen) › Häkchen
   **«Zu TestFlight hochladen»** › Run workflow. Das dauert etwa 15 Minuten.
8. **Auf dein iPhone:** App Store Connect › Apps › AFC › TestFlight. Nach 10 bis 30 Minuten
   erscheint der Build. Unter «Interne Tests» eine Gruppe anlegen und dich selbst
   (deine Apple-ID) hinzufügen. Dann auf dem iPhone die App «TestFlight» laden,
   Einladung annehmen und AFC installieren.

Die App lädt AFC vom Live-Server. AFC Go erscheint darin erst, wenn die Version mit
AFC Go live ist. Bis zum ersten echten Testflug sehen AFC Go nur Admins und wer die
iPhone-App hat, alle anderen sehen weiter «Flugtag». Für alle einschalten: Variable
`AFC_GO=1` bei Railway, oder Claude stellt es in der nächsten Version um.

Die Frage nach der Verschlüsselung (Exportbestimmungen) beantwortet die App selbst
(`ITSAppUsesNonExemptEncryption = NO`, AFC benutzt nur das normale HTTPS).

## Was nur auf einem echten iPhone geprüft werden kann

Die Tests auf GitHub prüfen den Rekorder-Kern mit nachgespielten Flügen und ob die
App fehlerfrei gebaut wird. Diese Dinge gehen nur draussen mit dem iPhone:

- Aufnahme läuft weiter mit dunklem Bildschirm und in der Hosentasche (blauer Balken oben).
- Höhe und Steigen aus dem Luftdruck stimmen mit dem Vario überein.
- Start und Landung werden richtig erkannt (auch Toplanden und nochmals Starten).
- Autofahrt, Bahn und Gondel ergeben keinen Flug.
- Variometer: suchen, verbinden, ausschalten und wieder einschalten, auch mit dunklem Bildschirm.
  Lesbar sind XCTRC (XC Tracer), LK8EX1 und LXWP0, dazu GPS als RMC und GGA. Liefert das
  Variometer kein GPS oder fällt es aus, gelten nach vier Sekunden wieder die Daten des iPhones.
- Benachrichtigung «Flug gespeichert» nach der Landung, Akku-Warnung unter 15 %.
- Ohne Empfang erscheint die Ersatzseite, und die Aufnahme läuft dort weiter.

Wichtig: Wenn iOS die App ganz beendet (z. B. bei sehr wenig Speicher), stoppt die
Aufnahme. Der bis dahin aufgezeichnete Teil bleibt gespeichert und kommt beim nächsten
Öffnen ins Flugbuch.

## Wenn AFC eine eigene Adresse bekommt

Die App lädt die Web-App von `afc-production-444da80d.up.railway.app`. Bei einer eigenen Domain
müssen drei Stellen angepasst und eine neue Version gebaut werden:

- `capacitor.config.json` › `server.url`
- `ios/App/App/Info.plist` › `WKAppBoundDomains` (neue Domain dazu, `localhost` bleibt)
- `www/index.html` › `HOST`

## Für Entwickler

```sh
cd app-ios
npm ci                 # braucht Node 24 oder neuer
npx cap sync ios       # kopiert www/ und capacitor.config.json ins Xcode-Projekt
npx cap open ios       # öffnet das Projekt in Xcode (nur auf einem Mac)
cd AFCGoCore && swift test
```

Nach `npx cap add ios` oder einem Update von Capacitor: `ios/App/CapApp-SPM/Package.swift`
nicht von Hand ändern, das macht Capacitor.
