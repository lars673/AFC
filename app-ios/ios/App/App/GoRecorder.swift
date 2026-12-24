import Foundation
import UIKit
import CoreLocation
import CoreMotion
import UserNotifications
import AFCGoCore

/// Die Aufzeichnung von AFC Go: GPS (1 Hz, auch mit dunklem Bildschirm), Luftdruck, Bewegungsart, Start- und
/// Landeerkennung, IGC-Datei. Alles läuft auf dem Hauptthread.
///
/// Standort «Beim Verwenden der App» genügt: Wer die Aufnahme im Vordergrund startet, zeichnet dank
/// Hintergrundmodus «location» weiter auf, auch wenn der Bildschirm dunkel ist (blaue Anzeige oben).
final class GoRecorder: NSObject, CLLocationManagerDelegate {
    static let shared = GoRecorder()

    enum Access: String { case granted, denied, prompt, reduced }

    var onFix: ((GoFix) -> Void)?
    var onPhase: ((GoPhase, Double?, Double?) -> Void)?
    var onFlight: ((StoredFlight) -> Void)?
    var onBattery: ((Double) -> Void)?
    /// Notfall: Zustand für die Flugkarte (Frage «Alles ok?», gemeldet, vorbei)
    var onEmergency: (([String: Any]) -> Void)?

    private(set) var recording = false
    private(set) var store: FlightStore?

    private let lm = CLLocationManager()
    private let altimeter = CMAltimeter()
    private let motion = CMMotionActivityManager()
    private let defaults = UserDefaults.standard
    private var detector = FlightDetector()
    private var vario = VarioFilter()
    private var fusion = AltitudeFusion()
    private var car = CarState()
    /// Fixe der letzten 15 min vor dem Start (daraus kommen die 60 s vor dem Start in die IGC-Datei)
    private var before: [GoFix] = []
    /// alle Fixe dieser Aufnahme (höchstens 8 h), für track({ since }) nach dunklem Bildschirm
    private var session: [GoFix] = []
    private var lastSec = -1.0
    private var pressure: (t: TimeInterval, alt: Double)? = nil
    private var vz: Double? = nil
    /// Liefert ein Variometer (VarioLink), gelten seine Werte statt GPS und Luftdruck des iPhones.
    private var varioGPS = SourceGate()
    private var varioBaro = SourceGate()
    private var pilot = ""
    private var glider = ""
    private var account: String? = nil
    private var waiters: [(Access) -> Void] = []
    private var batteryWarned = false
    private var flewThisSession = false

    // Notfall und Live-Link: laufen hier, damit sie auch mit dunklem Bildschirm und ohne offene Flugkarte wirken.
    struct LiveContact: Codable { var name: String; var phone: String }
    struct LiveConfig: Codable {
        var pos: String; var sos: String; var ok: String; var header: String; var url: String; var name: String
        var contacts: [LiveContact]
        var at: Double
    }
    private(set) var liveCfg: LiveConfig? = nil
    private var landings: [EmergencyPos] = []
    private let live = LiveQueue()
    private var watch = EmergencyWatch()
    private let accel = CMMotionManager()
    /// Beschleunigung: gleitender Mittelwert über 120 ms (kurze Klicks beim Anstossen zählen nicht), Spitzen der letzten Sekunden
    private var gWin: [Double] = []
    private var gPeaks: [(t: TimeInterval, g: Double)] = []
    private var emDelivered = false
    private var emText: String? = nil
    private var emNotified = 0
    private var emSms = 0              // so viele Notfallkontakte haben vom Server eine SMS bekommen
    private var emSmsTo: [String] = []
    private var emLastTry = 0.0
    private var stopPending = false
    static let askCategory = "AFC_SOS_ASK"

    private static let maxSession = 8 * 3600
    private static let beforeMs = 15.0 * 60 * 1000

    private override init() {
        super.init()
        lm.delegate = self
        lm.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        lm.distanceFilter = kCLDistanceFilterNone
        lm.activityType = .airborne
        lm.pausesLocationUpdatesAutomatically = false
        UIDevice.current.isBatteryMonitoringEnabled = true
        VarioLink.shared.onGPS = { [weak self] g in self?.take(g) }
        VarioLink.shared.onBaro = { [weak self] p, v in self?.varioPressure(pAlt: p, climb: v) }
        NotificationCenter.default.addObserver(self, selector: #selector(batteryChanged),
                                               name: UIDevice.batteryLevelDidChangeNotification, object: nil)
    }

    // MARK: Ablage

    /// Beim App-Start: Ablage öffnen, unterbrochene Flüge abschliessen (Landung = letzter Fix), alte hochgeladene löschen.
    func prepare() {
        guard store == nil else { return }
        loadConfig()
        registerCategories()
        do {
            let base = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                   appropriateFor: nil, create: true)
                .appendingPathComponent("AFCGo", isDirectory: true)
            let st = try FlightStore(dir: base)
            _ = try? st.recover()
            st.prune(keepUploaded: 100)
            store = st
        } catch {
            NSLog("AFC Go: Ablage nicht bereit: %@", String(describing: error))
        }
    }

    /// Abgeschlossene Flüge auf dem iPhone, neuester zuerst (der laufende fehlt, er ist noch nicht fertig).
    func storedFlights() -> [StoredFlight] {
        prepare()
        return store?.list().filter { $0.closed } ?? []
    }

    // MARK: Erlaubnis

    var access: Access {
        switch lm.authorizationStatus {
        case .notDetermined: return .prompt
        case .denied, .restricted: return .denied
        case .authorizedAlways, .authorizedWhenInUse:
            return lm.accuracyAuthorization == .fullAccuracy ? .granted : .reduced
        @unknown default: return .denied
        }
    }

    /// Standort erfragen, danach Bewegung & Fitness (Luftdruck, Auto) und Mitteilungen.
    func requestAccess(_ done: @escaping (Access) -> Void) {
        let finish: (Access) -> Void = { [weak self] a in
            guard let self = self else { done(a); return }
            self.askMotion {
                done(a)
                self.askNotifications()
            }
        }
        if access != .prompt { finish(access); return }
        waiters.append(finish)
        lm.requestWhenInUseAuthorization()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let a = access
        guard a != .prompt, !waiters.isEmpty else { return }
        let w = waiters
        waiters = []
        w.forEach { $0(a) }
    }

    private func askMotion(_ then: @escaping () -> Void) {
        guard CMMotionActivityManager.isActivityAvailable(),
              CMMotionActivityManager.authorizationStatus() == .notDetermined else { then(); return }
        let once = Once(then)
        let now = Date()
        motion.queryActivityStarting(from: now.addingTimeInterval(-60), to: now, to: .main) { _, _ in once.run() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { once.run() }
    }

    private func askNotifications() {
        let c = UNUserNotificationCenter.current()
        c.getNotificationSettings { s in
            guard s.authorizationStatus == .notDetermined else { return }
            c.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
    }

    // MARK: Aufnahme

    var phase: GoPhase { recording ? detector.phase : .ground }
    var takeoffAt: Double? { recording ? detector.takeoffAt : nil }
    var landedAt: Double? { recording ? detector.landedAt : nil }

    var battery: Double? {
        let l = UIDevice.current.batteryLevel
        return l >= 0 ? Double(l) : nil
    }

    /// Woher die Punkte der Aufnahme gerade kommen
    var gpsFromVario: Bool { recording && varioGPS.active(t: ProcessInfo.processInfo.systemUptime) }

    var noticeOk: Bool { defaults.bool(forKey: "goNoticeOk") }

    /// Aufnahme beginnen. Leere Angaben: die zuletzt verwendeten (die Offline-Seite kennt kein Konto).
    func start(pilot: String, glider: String, account: String) {
        prepare()
        defaults.set(true, forKey: "goNoticeOk")   // die Web-App startet erst nach «Verstanden»
        if !pilot.isEmpty { defaults.set(pilot, forKey: "goPilot") }
        if !glider.isEmpty { defaults.set(glider, forKey: "goGlider") }
        if !account.isEmpty { defaults.set(account, forKey: "goAccount") }
        guard !recording else { return }
        self.pilot = defaults.string(forKey: "goPilot") ?? ""
        self.glider = defaults.string(forKey: "goGlider") ?? ""
        let acct = defaults.string(forKey: "goAccount") ?? ""
        self.account = acct.isEmpty ? nil : acct
        detector = FlightDetector()
        vario = VarioFilter()
        fusion = AltitudeFusion()
        car = CarState()
        before = []
        session = []
        lastSec = -1
        pressure = nil
        vz = nil
        varioGPS.reset()
        varioBaro.reset()
        batteryWarned = false
        flewThisSession = false
        watch = EmergencyWatch(landings: landings)
        live.reset()
        emDelivered = false
        emText = nil
        emSms = 0
        emSmsTo = []
        stopPending = false
        gWin = []
        gPeaks = []
        recording = true
        lm.allowsBackgroundLocationUpdates = true
        lm.showsBackgroundLocationIndicator = true
        lm.startUpdatingLocation()
        if CMAltimeter.isRelativeAltitudeAvailable() {
            altimeter.startRelativeAltitudeUpdates(to: .main) { [weak self] data, _ in
                guard let self = self, let d = data else { return }
                self.pressureUpdate(t: d.timestamp, kPa: d.pressure.doubleValue)
            }
        }
        if CMMotionActivityManager.isActivityAvailable() {
            motion.startActivityUpdates(to: .main) { [weak self] a in
                guard let self = self, let a = a else { return }
                self.car.update(t: ProcessInfo.processInfo.systemUptime, automotive: a.automotive,
                                onFoot: a.walking || a.running || a.cycling, confident: a.confidence != .low)
            }
        }
        startAccel()
        live.phaseChanged()
        onPhase?(.ground, nil, nil)
    }

    /// Aufnahme beenden. Läuft ein Flug, wird er jetzt geschlossen und zurückgegeben.
    @discardableResult
    func stop() -> StoredFlight? {
        var out: StoredFlight? = nil
        if let st = store, st.current != nil {
            let landed = detector.landedAt ?? session.last?.t ?? Date().timeIntervalSince1970 * 1000
            out = try? st.finish(landedAt: landed)
        }
        halt()
        if let m = out { onFlight?(m) }
        return out
    }

    /// Die App wird beendet (weggewischt): Flug sauber schliessen und sagen, dass die Aufnahme nicht mehr läuft.
    func terminate() {
        guard recording else { return }
        let flying = detector.phase == .flying
        stop()
        if flying {
            notify(title: "Aufnahme gestoppt", body: "AFC wurde beendet. Der Flug bis hierher ist gespeichert.", always: true)
        }
    }

    /// Fixe dieser Aufnahme nach `since` (ms), höchstens die letzten 30 000.
    func fixes(since: Double) -> [GoFix] {
        let i = session.firstIndex { $0.t > since } ?? session.endIndex
        return Array(session[i...].suffix(30_000))
    }

    private func halt() {
        guard recording else { return }
        recording = false
        lm.stopUpdatingLocation()
        lm.allowsBackgroundLocationUpdates = false
        altimeter.stopRelativeAltitudeUpdates()
        motion.stopActivityUpdates()
        accel.stopAccelerometerUpdates()
        before = []
        live.phaseChanged()
        pushLive(final: true)
        onPhase?(.ground, nil, nil)
    }

    private func pressureUpdate(t: TimeInterval, kPa: Double) {
        guard kPa > 0, kPa.isFinite, !varioBaro.active(t: t) else { return }
        if fromVario { switchBaro(toVario: false) }
        let alt = PressureAltitude.meters(hPa: kPa * 10)
        pressure = (t, alt)
        vz = vario.update(t: t, alt: alt).vz
    }

    /// Höhe und Steigen vom Variometer. Sein Steigen gilt direkt, sonst rechnet AFC es aus der Druckhöhe.
    private func varioPressure(pAlt: Double?, climb: Double?) {
        guard recording, let alt = pAlt else { return }
        let t = ProcessInfo.processInfo.systemUptime
        _ = varioBaro.seen(t: t)
        if !fromVario { switchBaro(toVario: true) }
        pressure = (t, alt)
        let own = vario.update(t: t, alt: alt).vz
        vz = climb ?? own
    }

    /// Zwei Drucksensoren messen nie genau gleich: beim Wechsel Filter und Höhenabgleich neu beginnen, sonst entsteht ein falsches Steigen.
    private var fromVario = false
    private func switchBaro(toVario: Bool) {
        fromVario = toVario
        vario = VarioFilter()
        fusion = AltitudeFusion()
        pressure = nil
        vz = nil
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard recording else { return }
        for l in locations { take(l) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        NSLog("AFC Go: Standort: %@", String(describing: error))
    }

    private func take(_ l: CLLocation) {
        guard l.horizontalAccuracy >= 0, l.horizontalAccuracy <= 100 else { return }
        let up = ProcessInfo.processInfo.systemUptime
        guard !varioGPS.active(t: up) else { return }   // das iPhone-GPS läuft weiter (hält die App wach) und springt sofort ein
        let vAcc: Double? = l.verticalAccuracy > 0 ? l.verticalAccuracy : nil
        add(t: l.timestamp.timeIntervalSince1970, up: up, lat: l.coordinate.latitude, lon: l.coordinate.longitude,
            gpsAlt: vAcc != nil ? l.altitude : nil, vAcc: vAcc, gs: l.speed >= 0 ? l.speed : nil,
            trk: l.course >= 0 ? l.course : nil, acc: l.horizontalAccuracy)
    }

    /// Punkt vom Variometer. Weicht seine Uhr mehr als 15 Sekunden ab (kein sauberer GPS-Empfang), zählt er nicht.
    private func take(_ g: VarioGPS) {
        guard recording, abs(g.t / 1000 - Date().timeIntervalSince1970) < 15, (g.acc ?? 0) <= 100 else { return }
        let up = ProcessInfo.processInfo.systemUptime
        _ = varioGPS.seen(t: up)
        add(t: g.t / 1000, up: up, lat: g.lat, lon: g.lon, gpsAlt: g.alt, vAcc: g.alt != nil ? 10 : nil, gs: g.gs, trk: g.trk, acc: g.acc)
    }

    /// Höchstens ein Punkt pro Sekunde, gleich für iPhone und Variometer.
    private func add(t: TimeInterval, up: TimeInterval, lat: Double, lon: Double, gpsAlt: Double?, vAcc: Double?,
                     gs: Double?, trk: Double?, acc: Double?) {
        let sec = t.rounded(.down)
        guard sec > lastSec else { return }
        lastSec = sec
        var pAlt: Double? = nil
        if let p = pressure, up - p.t < 5 { pAlt = p.alt }
        let alt = fusion.update(t: up, pAlt: pAlt, gpsAlt: gpsAlt, vAcc: vAcc)
        let fix = GoFix(t: sec * 1000, lat: lat, lon: lon, alt: alt, gpsAlt: gpsAlt, pAlt: pAlt,
                        vz: pAlt != nil ? vz : nil, gs: gs, trk: trk, acc: acc)
        record(fix, uptime: up)
    }

    private func record(_ f: GoFix, uptime: TimeInterval) {
        session.append(f)
        if session.count > GoRecorder.maxSession { session.removeFirst(session.count - GoRecorder.maxSession) }
        let sample = FlightDetector.Sample(t: f.t, gs: f.gs, vz: f.vz, alt: f.alt, trk: f.trk,
                                           automotive: car.automotive(at: uptime))
        let events = detector.update(sample)
        if let st = store, st.current != nil {
            do { try st.append([f]) } catch { NSLog("AFC Go: Schreiben: %@", String(describing: error)) }
        } else {
            before.append(f)
            if let i = before.firstIndex(where: { $0.t >= f.t - GoRecorder.beforeMs }), i > 0 { before.removeFirst(i) }
        }
        for e in events { handle(e) }
        if !events.isEmpty { live.phaseChanged() }
        emergencyStep(f, uptime: uptime)
        if liveCfg != nil { live.add(f); pushLive() }
        if UIApplication.shared.applicationState == .active { onFix?(f) }
        checkBattery()
        if stopPending && !emergencyHolds { stopPending = false; stop() }
    }

    private func handle(_ e: FlightDetector.Event) {
        switch e {
        case .takeoff(let at):
            flewThisSession = true
            if let st = store, st.current == nil {
                let pre = before.filter { $0.t >= at - 60_000 }
                do {
                    _ = try st.begin(fixes: pre, takeoffAt: at, pilot: pilot, glider: glider, account: account,
                                     app: GoRecorder.appVersion, device: GoRecorder.deviceModel)
                } catch {
                    NSLog("AFC Go: Flug anlegen: %@", String(describing: error))
                }
                before = []
            }
            onPhase?(.flying, at, nil)
        case .relaunch:
            onPhase?(.flying, detector.takeoffAt, nil)
        case .landed(let at):
            onPhase?(.landed, detector.takeoffAt, at)
        case .closed(let takeoffAt, let landedAt):
            if let st = store, st.current != nil, let m = try? st.finish(landedAt: landedAt) {
                onFlight?(m)
                notify(title: "Flug gespeichert",
                       body: "\(GoRecorder.duration(landedAt - takeoffAt)) in der Luft. Öffne AFC, dann kommt er ins Flugbuch.")
            }
            before = []
            onPhase?(.ground, nil, nil)
        case .stop:
            if emergencyHolds { stopPending = true; return }   // erst aufhören, wenn die Notfall-Erkennung fertig ist
            let flew = flewThisSession
            stop()
            notify(title: "Aufnahme beendet",
                   body: flew ? "15 Minuten nach der Landung." : "3 Stunden ohne Start.")
        }
    }

    // MARK: Notfall

    /// Live-Link und Landeplätze von der Flugkarte (go.js nativeConfig). Bleibt gespeichert, falls iOS die App neu startet.
    func configure(live c: LiveConfig?, landings l: [EmergencyPos]) {
        liveCfg = c
        if let c = c, let d = try? JSONEncoder().encode(c) { defaults.set(d, forKey: "goLiveCfg") } else { defaults.removeObject(forKey: "goLiveCfg") }
        if !l.isEmpty {
            landings = l
            watch.setLandings(l)
            defaults.set(l.map { [$0.lat, $0.lon] }, forKey: "goLandings")
        }
        if c != nil { live.phaseChanged() }
    }

    /// Gespeicherte Einstellungen beim Start der App (ein Live-Link gilt höchstens 20 Stunden).
    private func loadConfig() {
        if let d = defaults.data(forKey: "goLiveCfg"), let c = try? JSONDecoder().decode(LiveConfig.self, from: d),
           Date().timeIntervalSince1970 * 1000 - c.at < 20 * 3600 * 1000 {
            liveCfg = c
        }
        if let raw = defaults.array(forKey: "goLandings") as? [[Double]] {
            landings = raw.filter { $0.count == 2 }.map { EmergencyPos(lat: $0[0], lon: $0[1]) }
        }
    }

    /// Die Erkennung hält die Aufnahme am Laufen: offene Frage, Aussenlandung unter Beobachtung oder gemeldeter Notfall
    /// (dann sieht die Live-Seite weiter, wo der Pilot ist, höchstens 3 Stunden).
    private var emergencyHolds: Bool {
        if watch.busy { return true }
        if let s = watch.sent { return Date().timeIntervalSince1970 * 1000 - s.at < 3 * 3600 * 1000 }
        return false
    }

    private func startAccel() {
        guard accel.isAccelerometerAvailable, !accel.isAccelerometerActive else { return }
        accel.accelerometerUpdateInterval = 1.0 / 25
        accel.startAccelerometerUpdates(to: .main) { [weak self] data, _ in
            guard let self = self, let a = data?.acceleration else { return }
            let g = (a.x * a.x + a.y * a.y + a.z * a.z).squareRoot()
            self.gWin.append(g)
            if self.gWin.count > 3 { self.gWin.removeFirst(self.gWin.count - 3) }
            let mean = self.gWin.reduce(0, +) / Double(self.gWin.count)
            guard mean > 2.5 else { return }
            let t = ProcessInfo.processInfo.systemUptime
            self.gPeaks.append((t: t, g: mean))
            if let i = self.gPeaks.firstIndex(where: { $0.t >= t - 10 }), i > 0 { self.gPeaks.removeFirst(i) }
        }
    }

    private func emergencyStep(_ f: GoFix, uptime: TimeInterval) {
        let g = gPeaks.filter { abs($0.t - uptime) <= 1.5 }.map { $0.g }.max()
        let s = EmergencySample(t: f.t, lat: f.lat, lon: f.lon, alt: f.alt, vz: f.vz, gs: f.gs, g: g,
                                flying: detector.phase == .flying)
        let ev = watch.update(s)
        if !ev.isEmpty { emergency(ev) }
        // gemeldet, aber noch nicht angekommen (kein Empfang): alle 30 s nochmals
        if let sent = watch.sent, !emDelivered, Date().timeIntervalSince1970 - emLastTry > 30 {
            postSOS(reason: sent.reason, at: sent.at, pos: sent.pos)
        }
    }

    private func emergency(_ events: [EmergencyEvent]) {
        for e in events {
            switch e {
            case let .ask(reason, _, deadline):
                askNotify(reason: reason, deadline: deadline)
            case let .send(reason, at, pos):
                emDelivered = false
                emSms = 0
                emSmsTo = []
                emText = SwissGrid.sosText(name: liveCfg?.name ?? pilot, reason: reason, pos: pos, t: at, link: liveCfg?.url)
                clearAskNotes()
                postSOS(reason: reason, at: at, pos: pos)
                sentNotify(pos: pos)
            case .clear:
                clearAskNotes()
                if emDelivered { postOK() }
                emDelivered = false
                emText = nil
            }
        }
        onEmergency?(emergencyStatus())
    }

    /// Antwort von der Flugkarte oder aus der Mitteilung: true = «Mir geht es gut», false = «Hilfe holen».
    func emergencyAnswer(ok: Bool) {
        let p = session.last.map { EmergencyPos(lat: $0.lat, lon: $0.lon, alt: $0.alt) }
        emergency(watch.answer(ok: ok, t: Date().timeIntervalSince1970 * 1000, pos: p))
    }

    /// Notfallknopf in der Flugkarte.
    func sosNow() {
        let p = session.last.map { EmergencyPos(lat: $0.lat, lon: $0.lon, alt: $0.alt) }
        emergency([watch.sos(t: Date().timeIntervalSince1970 * 1000, pos: p)])
    }

    func emergencyStatus() -> [String: Any] {
        func pos(_ p: EmergencyPos?) -> Any {
            guard let p = p else { return NSNull() }
            return ["lat": p.lat, "lon": p.lon, "alt": p.alt.map { $0 as Any } ?? NSNull()] as [String: Any]
        }
        if let a = watch.ask {
            return ["state": "ask", "reason": a.reason.rawValue, "at": a.at, "deadline": a.deadline,
                    "total": a.deadline - a.at, "pos": pos(a.pos)]
        }
        if let s = watch.sent {
            return ["state": "sent", "reason": s.reason.rawValue, "at": s.at, "pos": pos(s.pos), "delivered": emDelivered,
                    "notified": emNotified, "sms": emSms, "smsTo": emSmsTo, "text": emText.map { $0 as Any } ?? NSNull(), "live": liveCfg != nil]
        }
        return ["state": "watch"]
    }

    private func names() -> String {
        let n = (liveCfg?.contacts ?? []).map { $0.name.isEmpty ? $0.phone : $0.name }
        return n.joined(separator: " und ")
    }

    /// «Alles ok?» als Mitteilung mit zwei Knöpfen, jetzt und nochmals nach 30 und 60 s (wer am Boden liegt, merkt die erste oft nicht).
    private func askNotify(reason: EmergencyReason, deadline: Double) {
        let left = max(1, Int(((deadline - Date().timeIntervalSince1970 * 1000) / 60_000).rounded()))
        let who = names()
        let c = UNMutableNotificationContent()
        c.title = "Alles ok?"
        c.body = "\(reason.text). Antwortest du nicht, meldet AFC Go in \(left) \(left == 1 ? "Minute" : "Minuten") einen Notfall\(who.isEmpty ? "" : " an " + who)."
        c.sound = .default
        c.categoryIdentifier = GoRecorder.askCategory
        c.interruptionLevel = .timeSensitive
        c.threadIdentifier = "afc-sos"
        let center = UNUserNotificationCenter.current()
        for (i, delay) in [0.0, 30, 60].enumerated() {
            let trigger = delay > 0 ? UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false) : nil
            center.add(UNNotificationRequest(identifier: "afc-sos-ask-\(i)", content: c, trigger: trigger))
        }
    }

    private func clearAskNotes() {
        let ids = (0..<3).map { "afc-sos-ask-\($0)" }
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    private func sentNotify(pos: EmergencyPos?) {
        let c = UNMutableNotificationContent()
        let coords = pos.flatMap { SwissGrid.lv95(lat: $0.lat, lon: $0.lon) }.map { "Koordinaten für die Rega: " + SwissGrid.format($0) + ". " } ?? ""
        c.title = "Notfall gemeldet"
        c.body = liveCfg != nil
            ? "Deine Position ist auf deiner Live-Seite\(names().isEmpty ? "" : ", " + names() + " wird benachrichtigt"). \(coords)Rega 1414."
            : "Ohne Live-Link kann AFC Go niemanden benachrichtigen. Ruf die Rega an: 1414. \(coords)"
        c.sound = .default
        c.interruptionLevel = .timeSensitive
        c.threadIdentifier = "afc-sos"
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "afc-sos-sent", content: c, trigger: nil))
    }

    /// Ersetzt die Mitteilung «Notfall gemeldet», sobald der Server die SMS verschickt hat.
    private func smsNotify(pos: EmergencyPos?) {
        let c = UNMutableNotificationContent()
        let coords = pos.flatMap { SwissGrid.lv95(lat: $0.lat, lon: $0.lon) }.map { "Koordinaten für die Rega: " + SwissGrid.format($0) + ". " } ?? ""
        let who = emSmsTo.isEmpty ? "deine Notfallkontakte" : emSmsTo.joined(separator: " und ")
        c.title = "Notfall gemeldet"
        c.body = "SMS mit deiner Position an \(who) gesendet. \(coords)Rega 1414."
        c.sound = nil
        c.threadIdentifier = "afc-sos"
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "afc-sos-sent", content: c, trigger: nil))
    }

    private func postSOS(reason: EmergencyReason, at: Double, pos: EmergencyPos?) {
        emLastTry = Date().timeIntervalSince1970
        guard let c = liveCfg, let url = URL(string: c.sos) else { return }
        var body: [String: Any] = ["reason": reason.rawValue, "t": at]
        if let p = pos { body["lat"] = p.lat; body["lon"] = p.lon; if let a = p.alt { body["alt"] = a } }
        post(url, header: c.header, body: body) { [weak self] status, json in
            guard let self = self, status == 200 else { return }
            self.emDelivered = true
            if let n = json?["notified"] as? Int { self.emNotified = n }
            if let t = json?["text"] as? String { self.emText = t }
            self.emSms = json?["sms"] as? Int ?? 0
            self.emSmsTo = json?["smsTo"] as? [String] ?? []
            if self.emSms > 0 { self.smsNotify(pos: pos) }
            self.onEmergency?(self.emergencyStatus())
        }
    }

    private func postOK() {
        guard let c = liveCfg, let url = URL(string: c.ok) else { return }
        post(url, header: c.header, body: [:]) { _, _ in }
    }

    // MARK: Live-Link

    /// Punkte an den Server: alle 15 s in der Luft, alle 60 s am Boden, sofort bei Start und Landung; ohne Empfang später.
    private func pushLive(final: Bool = false) {
        guard let c = liveCfg, let url = URL(string: c.pos) else { return }
        let now = Date().timeIntervalSince1970 * 1000
        guard live.due(now: now, flying: detector.phase == .flying) else { return }
        let b = live.batch()
        var body: [String: Any] = ["fx": b.fixes, "phase": (final ? GoPhase.ground : phase).rawValue,
                                   "takeoffAt": AFCGoValue.num(takeoffAt), "landedAt": AFCGoValue.num(landedAt)]
        if let bt = battery { body["batt"] = bt }
        post(url, header: c.header, body: body) { [weak self] status, _ in
            guard let self = self else { return }
            let t = Date().timeIntervalSince1970 * 1000
            if status == 200 { self.live.sent(upTo: b.upTo, now: t) }
            else if status == 403 || status == 404 { self.live.sent(upTo: b.upTo, now: t); self.liveCfg = nil; self.defaults.removeObject(forKey: "goLiveCfg") }   // Link abgelaufen
            else { self.live.failed(now: t) }
        }
    }

    /// POST mit dem Schlüssel des Live-Links. done läuft auf dem Hauptthread: (HTTP-Status oder 0 ohne Netz, Antwort).
    private func post(_ url: URL, header: String, body: [String: Any], done: @escaping (Int, [String: Any]?) -> Void) {
        var r = URLRequest(url: url, timeoutInterval: 20)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue(header, forHTTPHeaderField: "X-AFC-Live")
        r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: r) { data, resp, _ in
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async { done(status, json) }
        }.resume()
    }

    // MARK: Akku und Mitteilungen

    @objc private func batteryChanged() {
        guard let l = battery else { return }
        onBattery?(l)
        checkBattery()
    }

    private func checkBattery() {
        guard recording, !batteryWarned, detector.phase == .flying, let l = battery, l < 0.15 else { return }
        batteryWarned = true
        notify(title: "Akku \(Int((l * 100).rounded())) %", body: "Die Aufnahme läuft weiter.")
    }

    /// Mitteilung, wenn AFC nicht offen ist (offen zeigt die Flugkarte es selbst).
    private func notify(title: String, body: String, always: Bool = false) {
        guard always || UIApplication.shared.applicationState != .active else { return }
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }

    /// Knöpfe in der Mitteilung «Alles ok?» (die Antwort kommt über AppDelegate auch bei gesperrtem iPhone an).
    private func registerCategories() {
        let ok = UNNotificationAction(identifier: "OK", title: "Mir geht es gut", options: [])
        let help = UNNotificationAction(identifier: "HELP", title: "Hilfe holen", options: [.destructive])
        let cat = UNNotificationCategory(identifier: GoRecorder.askCategory, actions: [ok, help], intentIdentifiers: [], options: [])
        UNUserNotificationCenter.current().setNotificationCategories([cat])
    }

    // MARK: Hilfen

    static func duration(_ ms: Double) -> String {
        let m = max(0, Int((ms / 60_000).rounded()))
        return m >= 60 ? "\(m / 60) h \(m % 60) min" : "\(m) min"
    }

    static var appVersion: String {
        let i = Bundle.main.infoDictionary
        let v = i?["CFBundleShortVersionString"] as? String ?? "?"
        let b = i?["CFBundleVersion"] as? String ?? "?"
        return "\(v) (\(b))"
    }

    static var deviceModel: String {
        var u = utsname()
        uname(&u)
        let bytes = Mirror(reflecting: u.machine).children.compactMap { $0.value as? Int8 }
            .prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }
        return String(decoding: bytes, as: UTF8.self)
    }
}

/// Zahl für JSON (nie NaN oder nil)
enum AFCGoValue {
    static func num(_ v: Double?) -> Any {
        if let v = v, v.isFinite { return v }
        return NSNull()
    }
}

/// Führt eine Aufgabe genau einmal aus (Antwort oder Zeitlimit, was zuerst kommt).
final class Once {
    private var fn: (() -> Void)?
    init(_ fn: @escaping () -> Void) { self.fn = fn }
    func run() {
        let f = fn
        fn = nil
        f?()
    }
}
