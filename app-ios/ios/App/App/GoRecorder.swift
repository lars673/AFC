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
        before = []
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
        if UIApplication.shared.applicationState == .active { onFix?(f) }
        checkBattery()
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
            let flew = flewThisSession
            stop()
            notify(title: "Aufnahme beendet",
                   body: flew ? "15 Minuten nach der Landung." : "3 Stunden ohne Start.")
        }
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
