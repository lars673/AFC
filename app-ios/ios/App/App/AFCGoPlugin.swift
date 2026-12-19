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
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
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
        r.onBattery = { [weak self] level in self?.notifyListeners("battery", data: ["level": level]) }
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

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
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

    static func fix(_ f: GoFix) -> [String: Any] {
        ["t": f.t, "lat": f.lat, "lon": f.lon, "alt": num(f.alt), "gpsAlt": num(f.gpsAlt), "pAlt": num(f.pAlt),
         "vz": num(f.vz), "gs": num(f.gs), "trk": num(f.trk), "acc": num(f.acc)]
    }

    static func flight(_ m: StoredFlight) -> [String: Any] {
        ["id": m.id, "name": m.name, "takeoffAt": num(m.takeoffAt), "landedAt": num(m.landedAt),
         "uploaded": m.uploaded, "flightId": str(m.flightId), "account": str(m.account), "closed": m.closed]
    }
}
