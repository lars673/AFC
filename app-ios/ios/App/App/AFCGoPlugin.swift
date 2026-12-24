import Foundation
import UIKit
import Capacitor
import AFCGoCore

/// AFC Go für die Web-App (go.js, go-upload.js und die Offline-Seite): Aufnahme starten und beenden,
/// Live-Fixe, Flüge auf dem iPhone fürs Flugbuch. In JavaScript: `Capacitor.Plugins.AFCGo`.
@objc(AFCGoPlugin)
public class AFCGoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AFCGoPlugin"
    public let jsName = "AFCGo"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "track", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "flights", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "igc", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markUploaded", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "varioStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "varioScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "varioScanStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "varioConnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "varioForget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "emergencyStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "emergencyAnswer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sos", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        let r = GoRecorder.shared
        r.prepare()
        r.onFix = { [weak self] f in self?.notifyListeners("fix", data: AFCGoPlugin.fix(f)) }
        r.onPhase = { [weak self] p, takeoffAt, landedAt in
            self?.notifyListeners("phase", data: ["phase": p.rawValue, "takeoffAt": AFCGoPlugin.num(takeoffAt),
                                                  "landedAt": AFCGoPlugin.num(landedAt)])
        }
        r.onFlight = { [weak self] m in self?.notifyListeners("flight", data: AFCGoPlugin.flight(m)) }
        VarioLink.shared.onChange = { [weak self] in self?.notifyListeners("vario", data: AFCGoPlugin.vario()) }
        r.onBattery = { [weak self] level in self?.notifyListeners("battery", data: ["level": level]) }
        r.onEmergency = { [weak self] e in self?.notifyListeners("emergency", data: e, retainUntilConsumed: true) }
    }

    // MARK: Methoden (Capacitor ruft sie auf einem eigenen Thread auf, die Aufnahme lebt auf dem Hauptthread)

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(AFCGoPlugin.status()) }
    }

    @objc override public func checkPermissions(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["location": GoRecorder.shared.access.rawValue]) }
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            GoRecorder.shared.requestAccess { a in call.resolve(["location": a.rawValue]) }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let pilot = call.getString("pilot") ?? ""
        let glider = call.getString("glider") ?? ""
        let account = call.getString("account") ?? ""
        DispatchQueue.main.async {
            let r = GoRecorder.shared
            guard r.access == .granted else {
                call.reject("Standort nicht erlaubt", "NO_LOCATION")
                return
            }
            r.start(pilot: pilot, glider: glider, account: account)
            call.resolve(AFCGoPlugin.status())
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [String: Any] = ["flight": NSNull()]
            if let m = GoRecorder.shared.stop() { out["flight"] = AFCGoPlugin.flight(m) }
            call.resolve(out)
        }
    }

    @objc func track(_ call: CAPPluginCall) {
        let since = call.getDouble("since") ?? 0
        DispatchQueue.main.async {
            call.resolve(["fixes": GoRecorder.shared.fixes(since: since).map { AFCGoPlugin.fix($0) }])
        }
    }

    @objc func flights(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["flights": GoRecorder.shared.storedFlights().map { AFCGoPlugin.flight($0) }])
        }
    }

    @objc func igc(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else { call.reject("Flug fehlt", "NO_ID"); return }
        DispatchQueue.main.async {
            guard let m = GoRecorder.shared.storedFlights().first(where: { $0.id == id }),
                  let text = try? GoRecorder.shared.store?.igc(id: id) else {
                call.reject("Flug nicht gefunden", "NOT_FOUND")
                return
            }
            call.resolve(["text": text, "name": m.name])
        }
    }

    @objc func markUploaded(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else { call.reject("Flug fehlt", "NO_ID"); return }
        let flightId = call.getString("flightId") ?? ""
        DispatchQueue.main.async {
            do {
                guard let st = GoRecorder.shared.store else { throw FlightStoreError.notFound }
                try st.markUploaded(id: id, flightId: flightId)
                call.resolve()
            } catch {
                call.reject("Flug nicht gefunden", "NOT_FOUND")
            }
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else { call.reject("Flug fehlt", "NO_ID"); return }
        DispatchQueue.main.async {
            guard let st = GoRecorder.shared.store else { call.reject("Flug nicht gefunden", "NOT_FOUND"); return }
            if st.current?.id == id { call.reject("Die Aufnahme läuft noch", "RECORDING"); return }
            do {
                try st.remove(id: id)
                call.resolve()
            } catch {
                call.reject("Flug nicht gefunden", "NOT_FOUND")
            }
        }
    }

    // Variometer über Bluetooth. varioStatus verbindet ein gemerktes Gerät wieder; suchen fragt beim ersten Mal nach Bluetooth.

    @objc func varioStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            VarioLink.shared.resume()
            call.resolve(AFCGoPlugin.vario())
        }
    }

    @objc func varioScan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            VarioLink.shared.scan()
            call.resolve(AFCGoPlugin.vario())
        }
    }

    @objc func varioScanStop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            VarioLink.shared.stopScan()
            call.resolve(AFCGoPlugin.vario())
        }
    }

    @objc func varioConnect(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else { call.reject("Gerät fehlt", "NO_ID"); return }
        DispatchQueue.main.async {
            guard VarioLink.shared.connect(id: id) else { call.reject("Gerät nicht gefunden", "NOT_FOUND"); return }
            call.resolve(AFCGoPlugin.vario())
        }
    }

    @objc func varioForget(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            VarioLink.shared.forget()
            call.resolve(AFCGoPlugin.vario())
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    // Notfall und Live-Link (die Erkennung läuft in GoRecorder, auch mit dunklem Bildschirm)

    /// { live: { pos, sos, ok, header, url, name, contacts:[{name, phone}] } | null, landings: [[lat, lon]] }
    @objc func configure(_ call: CAPPluginCall) {
        var cfg: GoRecorder.LiveConfig? = nil
        if let l = call.getObject("live"), let pos = l["pos"] as? String, let sos = l["sos"] as? String,
           let ok = l["ok"] as? String, let header = l["header"] as? String {
            let contacts = (l["contacts"] as? [[String: Any]] ?? []).compactMap { c -> GoRecorder.LiveContact? in
                guard let phone = c["phone"] as? String, !phone.isEmpty else { return nil }
                return GoRecorder.LiveContact(name: c["name"] as? String ?? "", phone: phone)
            }
            cfg = GoRecorder.LiveConfig(pos: pos, sos: sos, ok: ok, header: header, url: l["url"] as? String ?? "",
                                        name: l["name"] as? String ?? "", contacts: contacts,
                                        at: Date().timeIntervalSince1970 * 1000)
        }
        let lands: [EmergencyPos] = (call.getArray("landings") ?? []).compactMap { v in
            guard let a = v as? [Any], a.count == 2, let lat = (a[0] as? NSNumber)?.doubleValue,
                  let lon = (a[1] as? NSNumber)?.doubleValue else { return nil }
            return EmergencyPos(lat: lat, lon: lon)
        }
        DispatchQueue.main.async {
            GoRecorder.shared.configure(live: cfg, landings: lands)
            call.resolve()
        }
    }

    @objc func emergencyStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(GoRecorder.shared.emergencyStatus()) }
    }

    @objc func emergencyAnswer(_ call: CAPPluginCall) {
        let ok = call.getBool("ok") ?? true
        DispatchQueue.main.async {
            GoRecorder.shared.emergencyAnswer(ok: ok)
            call.resolve(GoRecorder.shared.emergencyStatus())
        }
    }

    @objc func sos(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            GoRecorder.shared.sosNow()
            call.resolve(GoRecorder.shared.emergencyStatus())
        }
    }

    // MARK: Werte für JavaScript (nie NaN oder nil: das liesse die Antwort scheitern)

    static func num(_ v: Double?) -> Any {
        if let v = v, v.isFinite { return v }
        return NSNull()
    }

    static func str(_ s: String?) -> Any {
        if let s = s { return s }
        return NSNull()
    }

    static func status() -> [String: Any] {
        let r = GoRecorder.shared
        let pending = r.storedFlights().filter { !$0.uploaded }.count
        return ["recording": r.recording, "phase": r.phase.rawValue, "takeoffAt": num(r.takeoffAt),
                "landedAt": num(r.landedAt), "battery": num(r.battery), "noticeOk": r.noticeOk,
                "pending": pending, "location": r.access.rawValue]
    }

    static func vario() -> [String: Any] {
        let v = VarioLink.shared
        return ["state": v.state.rawValue, "name": str(v.savedName), "reading": v.reading, "gps": v.hasGPS,
                "unreadable": v.unreadable, "used": GoRecorder.shared.gpsFromVario,
                "battery": num(v.battery), "alt": num(v.pAlt), "vz": num(v.vz),
                "found": v.found.map { ["id": $0.id, "name": $0.name, "rssi": $0.rssi] as [String: Any] }]
    }

    static func fix(_ f: GoFix) -> [String: Any] {
        ["t": f.t, "lat": f.lat, "lon": f.lon, "alt": num(f.alt), "gpsAlt": num(f.gpsAlt), "pAlt": num(f.pAlt),
         "vz": num(f.vz), "gs": num(f.gs), "trk": num(f.trk), "acc": num(f.acc)]
    }

    static func flight(_ m: StoredFlight) -> [String: Any] {
        ["id": m.id, "name": m.name, "takeoffAt": num(m.takeoffAt), "landedAt": num(m.landedAt),
         "uploaded": m.uploaded, "flightId": str(m.flightId), "account": str(m.account), "closed": m.closed]
    }
}
