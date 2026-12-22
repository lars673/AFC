import Foundation

/// GPS-Punkt eines Variometers. t in ms seit 1970 (UTC), alt in m ü. M., gs in m/s, trk in Grad, acc in m.
public struct VarioGPS: Equatable {
    public var t: Double
    public var lat: Double
    public var lon: Double
    public var alt: Double?
    public var gs: Double?
    public var trk: Double?
    public var acc: Double?
}

public enum VarioEvent: Equatable {
    case gps(VarioGPS)
    /// Druckhöhe (ISA) in m und Steigen in m/s
    case baro(pAlt: Double?, vz: Double?)
    /// Akku des Variometers, 0 bis 1
    case battery(Double)
}

/// Liest, was Variometer über Bluetooth senden: $XCTRC (XC Tracer), $LK8EX1, $LXWP0 sowie GPS als RMC und GGA (NMEA).
/// Die Daten kommen in Stücken (oft 20 Bytes), darum sammelt der Leser bis zum Zeilenende. Sätze ohne richtige
/// Prüfsumme zählen nicht: ein verstümmelter Punkt wäre schlimmer als ein fehlender.
public struct VarioParser {
    private var line: [UInt8] = []
    private var overflow = false
    private var gga: (tod: Double, alt: Double, acc: Double?)? = nil
    private static let maxLine = 256

    public init() {}

    public mutating func feed(_ data: Data) -> [VarioEvent] {
        var out: [VarioEvent] = []
        for b in data {
            if b == 0x24 { line = [b]; overflow = false; continue }   // $ beginnt immer einen neuen Satz
            if b == 0x0A || b == 0x0D {
                if !overflow, !line.isEmpty { out += sentence(String(decoding: line, as: UTF8.self)) }
                line = []
                overflow = false
                continue
            }
            if line.isEmpty || overflow { continue }
            if line.count >= VarioParser.maxLine { overflow = true; line = []; continue }
            line.append(b)
        }
        return out
    }

    /// Felder eines Satzes ohne $ und Prüfsumme; nil, wenn die Prüfsumme fehlt oder nicht stimmt.
    static func fields(_ s: String) -> [String]? {
        guard s.hasPrefix("$"), let star = s.lastIndex(of: "*") else { return nil }
        let body = s[s.index(after: s.startIndex)..<star]
        let hex = s[s.index(after: star)...].trimmingCharacters(in: .whitespaces)
        guard hex.count == 2, let want = UInt8(hex, radix: 16) else { return nil }
        guard body.utf8.reduce(UInt8(0), ^) == want else { return nil }
        return body.split(separator: ",", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
    }

    private mutating func sentence(_ s: String) -> [VarioEvent] {
        guard let f = VarioParser.fields(s), let id = f.first else { return [] }
        switch id {
        case "XCTRC": return VarioParser.xctrc(f)
        case "LK8EX1": return VarioParser.lk8ex1(f)
        case "LXWP0": return VarioParser.lxwp0(f)
        default:
            guard id.count == 5 else { return [] }
            if id.hasSuffix("GGA") { readGGA(f); return [] }
            if id.hasSuffix("RMC") { return rmc(f) }
            return []
        }
    }

    // MARK: Sätze der Variometer

    /// $XCTRC,Jahr,Monat,Tag,Std,Min,Sek,Hundertstel,Breite,Länge,Höhe,Tempo m/s,Kurs,Steigen m/s,(frei …),Druck hPa,Akku %
    private static func xctrc(_ f: [String]) -> [VarioEvent] {
        guard f.count >= 17 else { return [] }
        var out: [VarioEvent] = []
        if let t = utc(f[1], f[2], f[3], Double(f[4]), Double(f[5]), Double(f[6]), (Double(f[7]) ?? 0) / 100),
           let lat = num(f[8]), let lon = num(f[9]), valid(lat, lon) {
            out.append(.gps(VarioGPS(t: t, lat: lat, lon: lon, alt: num(f[10]), gs: positive(f[11]), trk: course(f[12]), acc: nil)))
        }
        let p = num(f[f.count - 2]).flatMap { pressureAlt($0) }, v = climb(num(f[13]))
        if p != nil || v != nil { out.append(.baro(pAlt: p, vz: v)) }
        if let b = num(f[f.count - 1]), b >= 0, b <= 100 { out.append(.battery(b / 100)) }
        return out
    }

    /// $LK8EX1,Druck Pa,Druckhöhe m,Steigen cm/s,Temperatur,Akku. 999999, 99999, 9999 und 999 heissen «nicht da».
    private static func lk8ex1(_ f: [String]) -> [VarioEvent] {
        guard f.count >= 6 else { return [] }
        var out: [VarioEvent] = [], p: Double? = nil
        if let pa = num(f[1]), pa != 999_999 { p = pressureAlt(pa / 100) }
        if p == nil, let a = num(f[2]), a != 99_999, abs(a) < 12_000 { p = a }
        let v = num(f[3]).flatMap { $0 == 9_999 ? nil : climb($0 / 100) }
        if p != nil || v != nil { out.append(.baro(pAlt: p, vz: v)) }
        if let b = num(f[5]), b >= 1_000, b <= 1_100 { out.append(.battery((b - 1_000) / 100)) }
        return out
    }

    /// $LXWP0,Logger,Fahrt km/h,Druckhöhe m,sechs Steigwerte m/s (der letzte ist der neuste),Kurs,Windrichtung,Wind
    private static func lxwp0(_ f: [String]) -> [VarioEvent] {
        guard f.count >= 5 else { return [] }
        let p = num(f[3]).flatMap { abs($0) < 12_000 ? $0 : nil }
        let v = climb(f[4..<min(10, f.count)].compactMap { num($0) }.last)
        return p != nil || v != nil ? [.baro(pAlt: p, vz: v)] : []
    }

    // MARK: GPS nach NMEA

    /// $GPGGA,Zeit,Breite,N,Länge,E,Qualität,Satelliten,HDOP,Höhe,M,…
    private mutating func readGGA(_ f: [String]) {
        guard f.count >= 10, let tod = VarioParser.timeOfDay(f[1]), let q = Int(f[6]), q > 0, let a = VarioParser.num(f[9]) else { return }
        gga = (tod, a, VarioParser.num(f[8]).flatMap { $0 > 0 && $0 < 50 ? $0 * 5 : nil })
    }

    /// $GPRMC,Zeit,A,Breite,N,Länge,E,Knoten,Kurs,Datum,…  Die Höhe kommt aus dem GGA-Satz dazu (höchstens 2 s alt).
    private func rmc(_ f: [String]) -> [VarioEvent] {
        guard f.count >= 10, f[2] == "A", let tod = VarioParser.timeOfDay(f[1]), f[9].count == 6, let dmy = Int(f[9]),
              let lat = VarioParser.degrees(f[3], f[4], width: 2), let lon = VarioParser.degrees(f[5], f[6], width: 3),
              VarioParser.valid(lat, lon) else { return [] }
        guard let t = VarioParser.utc(String(2000 + dmy % 100), String(dmy / 100 % 100), String(dmy / 10_000), 0, 0, 0, tod) else { return [] }
        var alt: Double? = nil, acc: Double? = nil
        if let g = gga {
            let d = abs(g.tod - tod)
            if min(d, 86_400 - d) <= 2 { alt = g.alt; acc = g.acc }
        }
        return [.gps(VarioGPS(t: t, lat: lat, lon: lon, alt: alt, gs: VarioParser.positive(f[7]).map { $0 * 0.514444 },
                              trk: VarioParser.course(f[8]), acc: acc))]
    }

    // MARK: Hilfen

    static func num(_ s: String) -> Double? {
        guard let v = Double(s), v.isFinite else { return nil }
        return v
    }
    private static func positive(_ s: String) -> Double? { num(s).flatMap { $0 >= 0 && $0 < 200 ? $0 : nil } }
    private static func course(_ s: String) -> Double? { num(s).flatMap { $0 >= 0 && $0 <= 360 ? $0 : nil } }
    private static func climb(_ v: Double?) -> Double? { v.flatMap { abs($0) <= 40 ? $0 : nil } }
    private static func pressureAlt(_ hPa: Double) -> Double? { hPa > 250 && hPa < 1_100 ? PressureAltitude.meters(hPa: hPa) : nil }
    private static func valid(_ lat: Double, _ lon: Double) -> Bool { abs(lat) <= 90 && abs(lon) <= 180 && !(lat == 0 && lon == 0) }

    /// hhmmss oder hhmmss.sss in Sekunden seit Mitternacht
    private static func timeOfDay(_ s: String) -> Double? {
        guard s.count >= 6, let v = num(s), v >= 0 else { return nil }
        let h = (v / 10_000).rounded(.down), m = ((v - h * 10_000) / 100).rounded(.down), sec = v - h * 10_000 - m * 100
        return h < 24 && m < 60 && sec < 61 ? h * 3_600 + m * 60 + sec : nil
    }
    /// ddmm.mmmm oder dddmm.mmmm mit Himmelsrichtung
    private static func degrees(_ s: String, _ dir: String, width: Int) -> Double? {
        guard s.count > width, let d = Double(s.prefix(width)), let m = num(String(s.dropFirst(width))), m >= 0, m < 60 else { return nil }
        switch dir {
        case "N", "E": return d + m / 60
        case "S", "W": return -(d + m / 60)
        default: return nil
        }
    }
    private static func utc(_ y: String, _ mo: String, _ d: String, _ h: Double?, _ mi: Double?, _ s: Double?, _ extra: Double) -> Double? {
        guard let y = Int(y), let mo = Int(mo), let d = Int(d), let h = h, let mi = mi, let s = s,
              y >= 2020, y < 2100, (1...12).contains(mo), (1...31).contains(d), h < 24, mi < 60, s < 61,
              let day = IGC.utc.date(from: DateComponents(year: y, month: mo, day: d)) else { return nil }
        return (day.timeIntervalSince1970 + h * 3_600 + mi * 60 + s + extra) * 1_000
    }
}

/// Merkt sich, ob das Variometer gerade liefert. Schweigt es länger als `timeout` Sekunden, übernimmt das iPhone.
public struct SourceGate {
    private let timeout: Double
    private var last: Double? = nil
    public init(timeout: Double = 4) { self.timeout = timeout }
    /// Wert vom Variometer. true, wenn es gerade erst (wieder) übernimmt.
    public mutating func seen(t: Double) -> Bool {
        let fresh = !active(t: t)
        last = t
        return fresh
    }
    public func active(t: Double) -> Bool { last.map { t - $0 < timeout } ?? false }
    public mutating func reset() { last = nil }
}
