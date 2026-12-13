# iOS: AFC-Widget (für die App-Hülle 14.0)

Was hier liegt, kommt in die Capacitor-App-Hülle (Update-Plan 14.0, Februar 2027). Bis dahin zeigt die
Gratis-App Scriptable dasselbe Widget an (Profil › iPhone-Widget, `lib/widget.js`).

- `AFCWidget/AFCWidget.swift`: WidgetKit-Erweiterung. Homescreen klein und mittel, Sperrbildschirm rund,
  rechteckig und als Zeile. Liest `GET /api/widget?k=…` (gleiche Daten wie das Scriptable-Skript),
  merkt sich den letzten Stand für offline, lädt alle 30 Minuten neu, Tippen öffnet den Startplatz.
- `AFCWidget/WidgetBridge.swift`: Capacitor-Plugin in der App. Schreibt den persönlichen Link in die
  App Group `group.ch.afc.app`, damit das Widget ihn lesen kann.

## Einbau (einmal, in Xcode auf dem Mac)

1. `npx cap add ios`, dann `ios/App/App.xcworkspace` in Xcode öffnen.
2. File › New › Target › **Widget Extension**, Name `AFCWidget`, ohne «Live Activity» und ohne «Configuration Intent».
   Die erzeugte Swift-Datei durch `AFCWidget/AFCWidget.swift` ersetzen.
3. Bei der App **und** beim Widget unter Signing & Capabilities › **App Groups** `group.ch.afc.app` hinzufügen.
4. `WidgetBridge.swift` zum App-Target hinzufügen (nicht zum Widget).
5. In `app.js` nach dem Erstellen des Widget-Links: `window.Capacitor?.Plugins?.AFCWidget?.setURL({ url })`,
   beim Abmelden und Löschen `clear()`. Damit braucht es in der App keinen Kopier-Schritt mehr.

Voraussetzung: Apple-Entwicklerkonto (für TestFlight und App Store ohnehin nötig). Mindestens iOS 17
(`containerBackground`, `#Preview`). Noch nicht in Xcode kompiliert: beim Einbau zuerst bauen und die Vorschau ansehen.
