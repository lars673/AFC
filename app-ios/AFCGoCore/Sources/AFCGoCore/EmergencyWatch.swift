import Foundation

// AFC Go Notfall auf dem iPhone: dieselben Regeln und Zahlen wie lib/notfall.js in der Web-App
// (gleiche Testfälle in EmergencyWatchTests.swift und test/notfall.test.js).
//
// Erkannt wird nur, was nach einem Unfall aussieht, und immer erst am Boden:
//   aufprall  Stillstand direkt nach starkem Sinken (Retter, Klapper bis zum Boden) oder hartem Schlag
//   still     Aussenlandung (weit weg von jedem Landeplatz) und danach lange keine Bewegung
// Dann fragt die App «Alles ok?». Antwortet niemand, geht nach Ablauf der Zeit die Notfallmeldung raus.

/// Zahlen der Erkennung. Gleich in lib/notfall.js (NOTFALL).
public struct EmergencyConfig {
    public var armMs: Double = 180_000
    public var stillGs: Double = 1.5
    public var stillMs: Double = 20_000
    public var impactWin: Double = 6_000
    public var impactVz: Double = -3.0
    public var impactDrop: Double = 18
    public var impactG: Double = 5
    public var outM: Double = 400
    public var outStillMs: Double = 25 * 60_000
    public var moveM: Double = 30
    public var askImpactMs: Double = 90_000
    public var askStillMs: Double = 180_000
    public init() {}
    public static let standard = EmergencyConfig()
}

public enum EmergencyReason: String {
    case aufprall, still, knopf

    public var text: String {
        switch self {
        case .aufprall: return "Harte Landung erkannt"
        case .still: return "Lange keine Bewegung nach einer Aussenlandung"
        case .knopf: return "Notfallknopf gedrückt"
        }
    }
}

public struct EmergencyPos: Equatable {
    public var lat: Double
    public var lon: Double
    public var alt: Double?
    public init(lat: Double, lon: Double, alt: Double? = nil) {
        self.lat = lat
        self.lon = lon
        self.alt = alt
    }
}

/// Ein Fix für die Erkennung (1 pro Sekunde). g: höchste Beschleunigung in g rund um diesen Fix (oder nil).
public struct EmergencySample {
    public var t: Double
    public var lat: Double
    public var lon: Double
    public var alt: Double?
    public var vz: Double?
    public var gs: Double?
    public var g: Double?
    public var flying: Bool
    public init(t: Double, lat: Double, lon: Double, alt: Double? = nil, vz: Double? = nil, gs: Double? = nil,
                g: Double? = nil, flying: Bool) {
        self.t = t
        self.lat = lat
        self.lon = lon
        self.alt = alt
        self.vz = vz
        self.gs = gs
        self.g = g
        self.flying = flying
    }
}

public enum EmergencyEvent: Equatable {
    case ask(reason: EmergencyReason, at: Double, deadline: Double)
    case send(reason: EmergencyReason, at: Double, pos: EmergencyPos?)
    case clear
}

public final class EmergencyWatch {
    public enum State: String { case watch, ask, sent }

    public struct Ask {
        public let reason: EmergencyReason
        public let at: Double
        public let deadline: Double
        public let pos: EmergencyPos?
    }

    public struct Sent {
        public let reason: EmergencyReason
        public let at: Double
        public let pos: EmergencyPos?
    }

    private let cfg: EmergencyConfig
    private var landings: [EmergencyPos]
    private var buf: [EmergencySample] = []
    private var flyAt: Double? = nil
    private var still: EmergencyPos? = nil
    private var stillAt: Double = 0
    private var checked = false
    private var out: EmergencyPos? = nil
    private var outAt: Double = 0
    public private(set) var ask: Ask? = nil
    private var done = false
    public private(set) var sent: Sent? = nil

    public init(landings: [EmergencyPos] = [], cfg: EmergencyConfig = .standard) {
        self.cfg = cfg
        self.landings = landings.filter { $0.lat.isFinite && $0.lon.isFinite }
    }

    public func setLandings(_ list: [EmergencyPos]) {
        landings = list.filter { $0.lat.isFinite && $0.lon.isFinite }
    }

    public var state: State { sent != nil ? .sent : ask != nil ? .ask : .watch }

    /// Wartet die Erkennung noch auf etwas (offene Frage oder Aussenlandung unter Beobachtung)? Dann darf die
    /// Aufnahme nicht 15 Minuten nach der Landung aufhören, sonst bliebe ein Unfall ohne Meldung.
    public var busy: Bool { ask != nil || out != nil || (still != nil && !checked && flyAt != nil) }

    public func update(_ s: EmergencySample) -> [EmergencyEvent] {
        var ev: [EmergencyEvent] = []
        guard s.t.isFinite, s.lat.isFinite, s.lon.isFinite else { return ev }
        if s.flying {
            if flyAt == nil || s.t - flyAt! > cfg.armMs {   // neuer Flug
                checked = false
                out = nil
                done = false
            }
            flyAt = s.t
        }
        buf.append(s)
        if let i = buf.firstIndex(where: { $0.t >= s.t - 120_000 }), i > 0 { buf.removeFirst(i) }

        // offene Frage: Zeit abgelaufen?
        if let a = ask {
            if s.t >= a.deadline { ev.append(fire(a.reason, s)) }
            return ev
        }
        let armed = flyAt != nil && s.t - flyAt! <= cfg.armMs
        // nach einer Aussenlandung zählt nur echtes Weggehen (GPS-Rauschen und Zusammenpacken am Ort nicht)
        if let o = out, EmergencyWatch.distM(o, EmergencyPos(lat: s.lat, lon: s.lon)) > cfg.moveM { out = nil }
        let isStill = s.gs.map { $0.isFinite && $0 < cfg.stillGs } ?? false
        if !isStill {
            still = nil
            return ev
        }
        if still == nil {
            still = EmergencyPos(lat: s.lat, lon: s.lon)
            stillAt = s.t
        }
        if done { return ev }

        // 1) Aufprall: einmal je Flug, sobald der Stillstand 20 s dauert
        if armed, !checked, let st = still, s.t - stillAt >= cfg.stillMs {
            checked = true
            let t0 = stillAt
            let before = buf.filter { $0.t >= t0 - cfg.impactWin && $0.t <= t0 }
            let vzs = before.compactMap { $0.vz }.filter { $0.isFinite }
            let alts = before.compactMap { $0.alt }.filter { $0.isFinite }
            let vzMean: Double? = vzs.count >= 3 ? vzs.reduce(0, +) / Double(vzs.count) : nil
            let drop: Double? = alts.count >= 2 ? alts.first! - alts.last! : nil
            let gMax = buf.filter { $0.t >= t0 - 3000 && $0.t <= t0 + 3000 }.compactMap { $0.g }.filter { $0.isFinite }.max() ?? 0
            var hard = gMax >= cfg.impactG
            if let v = vzMean { hard = hard || v <= cfg.impactVz } else if let d = drop { hard = hard || d >= cfg.impactDrop }
            if hard {
                ev.append(open(.aufprall, s, cfg.askImpactMs, at: nil))
                return ev
            }
            // weit weg von jedem Landeplatz? Dann ab jetzt auf lange Stille achten
            let near = landings.contains { EmergencyWatch.distM($0, st) <= cfg.outM }
            if !near && !landings.isEmpty {
                out = st
                outAt = t0
            }
        }
        // 2) lange keine Bewegung nach der Aussenlandung
        if let o = out, s.t - outAt >= cfg.outStillMs {
            out = nil
            ev.append(open(.still, s, cfg.askStillMs, at: EmergencyPos(lat: o.lat, lon: o.lon, alt: s.alt)))
        }
        return ev
    }

    private func open(_ reason: EmergencyReason, _ s: EmergencySample, _ ms: Double, at pos: EmergencyPos?) -> EmergencyEvent {
        let p = pos ?? EmergencyPos(lat: s.lat, lon: s.lon, alt: s.alt)
        ask = Ask(reason: reason, at: s.t, deadline: s.t + ms, pos: p)
        return .ask(reason: reason, at: s.t, deadline: s.t + ms)
    }

    private func fire(_ reason: EmergencyReason, _ s: EmergencySample) -> EmergencyEvent {
        let pos = ask?.pos ?? EmergencyPos(lat: s.lat, lon: s.lon, alt: s.alt)
        ask = nil
        done = true
        sent = Sent(reason: reason, at: s.t, pos: pos)
        return .send(reason: reason, at: s.t, pos: pos)
    }

    private var lastPos: EmergencyPos? {
        guard let l = buf.last else { return nil }
        return EmergencyPos(lat: l.lat, lon: l.lon, alt: l.alt)
    }

    /// Antwort auf «Alles ok?»: true = gut (nichts senden), false = Hilfe holen (sofort).
    public func answer(ok: Bool, t: Double, pos: EmergencyPos? = nil) -> [EmergencyEvent] {
        if ok {
            let had = ask != nil || sent != nil
            ask = nil
            done = true
            sent = nil
            out = nil
            return had ? [.clear] : []
        }
        let reason = ask?.reason ?? .knopf
        if ask == nil { ask = Ask(reason: reason, at: t, deadline: t, pos: pos ?? lastPos) }
        return [fireAt(reason, t: t)]
    }

    /// Notfallknopf: sofort senden, mit der letzten Position.
    public func sos(t: Double, pos: EmergencyPos? = nil) -> EmergencyEvent {
        ask = Ask(reason: .knopf, at: t, deadline: t, pos: pos ?? lastPos)
        return fireAt(.knopf, t: t)
    }

    private func fireAt(_ reason: EmergencyReason, t: Double) -> EmergencyEvent {
        let pos = ask?.pos ?? lastPos
        ask = nil
        done = true
        sent = Sent(reason: reason, at: t, pos: pos)
        return .send(reason: reason, at: t, pos: pos)
    }

    /// Abstand in Metern (Kugel, genügt auf wenige Kilometer).
    public static func distM(_ a: EmergencyPos, _ b: EmergencyPos) -> Double {
        let r = Double.pi / 180
        let dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r
        let s = pow(sin(dLat / 2), 2) + cos(a.lat * r) * cos(b.lat * r) * pow(sin(dLon / 2), 2)
        return 2 * 6_371_000 * asin(min(1, s.squareRoot()))
    }
}

/// Schweizer Landeskoordinaten für die Rega und der Text der Notfallmeldung (wie lib/notfall.js).
public enum SwissGrid {
    /// WGS84 → LV95 (Näherung von swisstopo, etwa 1 m genau). Ausserhalb der Schweiz und Umgebung nil.
    public static func lv95(lat: Double, lon: Double) -> (e: Int, n: Int)? {
        guard lat.isFinite, lon.isFinite, lat >= 45.3, lat <= 48.3, lon >= 5.4, lon <= 11.0 else { return nil }
        let p = (lat * 3600 - 169_028.66) / 10_000, l = (lon * 3600 - 26_782.5) / 10_000
        let e = 2_600_072.37 + 211_455.93 * l - 10_938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l
        let n = 1_200_147.07 + 308_807.95 * p + 3_745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p
        return (Int(e.rounded()), Int(n.rounded()))
    }

    /// «2'632'451 / 1'168'120» (so liest man sie der Rega vor)
    public static func format(_ c: (e: Int, n: Int)?) -> String {
        guard let c = c else { return "–" }
        return "\(group(c.e)) / \(group(c.n))"
    }

    static func group(_ v: Int) -> String {
        let s = String(v)
        var out = ""
        for (i, ch) in s.enumerated() {
            if i > 0 && (s.count - i) % 3 == 0 { out.append("'") }
            out.append(ch)
        }
        return out
    }

    /// «46,68123° N, 7,85432° O»
    public static func wgs(lat: Double, lon: Double) -> String {
        let f: (Double) -> String = { String(format: "%.5f", abs($0)).replacingOccurrences(of: ".", with: ",") }
        return "\(f(lat))° \(lat >= 0 ? "N" : "S"), \(f(lon))° \(lon >= 0 ? "O" : "W")"
    }

    /// Text der Notfallmeldung (SMS-Entwurf und Mitteilung), gleich wie sosText() in lib/notfall.js.
    public static func sosText(name: String, reason: EmergencyReason, pos: EmergencyPos?, t: Double, link: String?) -> String {
        let df = DateFormatter()
        df.locale = Locale(identifier: "de_CH")
        df.timeZone = TimeZone(identifier: "Europe/Zurich")
        df.dateFormat = "HH:mm"
        let when = df.string(from: Date(timeIntervalSince1970: t / 1000))
        var lines = ["NOTFALL Gleitschirm\(name.isEmpty ? "" : ": " + name). \(reason.text) um \(when)."]
        if let p = pos {
            if let c = lv95(lat: p.lat, lon: p.lon) { lines.append("Koordinaten LV95 \(format(c))") }
            let alt = p.alt.map { ", \(Int($0.rounded())) m ü. M." } ?? ""
            lines.append("GPS \(wgs(lat: p.lat, lon: p.lon))\(alt)")
            lines.append(String(format: "Karte: https://map.geo.admin.ch/?swisssearch=%.5f,%.5f", p.lat, p.lon))
        }
        if let l = link, !l.isEmpty { lines.append("Live: \(l)") }
        lines.append("Bitte versuche mich zu erreichen. Rega 1414.")
        return lines.joined(separator: "\n")
    }
}
