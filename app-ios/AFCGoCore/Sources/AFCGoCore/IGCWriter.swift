import Foundation

/// IGC-Datei (FAI-Format) für AFC Go: Kopf und B-Sätze (1 Hz), Zeiten in UTC, Zeilenende CRLF.
public enum IGC {
    static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    /// Kopf der Datei. firstFix: Zeit des ersten B-Satzes in ms (gibt das Datum).
    public static func header(firstFix: Double, pilot: String, glider: String, app: String, device: String) -> String {
        let d = utc.dateComponents([.year, .month, .day], from: Date(timeIntervalSince1970: firstFix / 1000))
        let date = pad(d.day ?? 1, 2) + pad(d.month ?? 1, 2) + pad((d.year ?? 2000) % 100, 2)
        let lines = [
            "AXAFAFC AFC Go",
            "HFDTEDATE:\(date),01",
            "HFPLTPILOTINCHARGE:\(clean(pilot))",
            "HFGTYGLIDERTYPE:\(clean(glider))",
            "HFGIDGLIDERID:",
            "HFDTMGPSDATUM:WGS84",
            "HFRFWFIRMWAREVERSION:\(clean(app))",
            "HFRHWHARDWAREVERSION:\(clean(device))",
            "HFFTYFRTYPE:AFC,AFC Go",
            "HFGPSRECEIVER:Apple,\(clean(device))",
            "HFPRSPRESSALTSENSOR:Apple,\(clean(device))",
            "HFALGALTGPS:GEO",
            "HFALPALTPRESSURE:ISA"
        ]
        return lines.joined(separator: "\r\n") + "\r\n"
    }

    /// B-Satz: Zeit, Breite, Länge, Gültigkeit (A mit GPS-Höhe, sonst V), Druckhöhe, GPS-Höhe. Immer 35 Zeichen.
    public static func bRecord(_ f: GoFix) -> String {
        let c = utc.dateComponents([.hour, .minute, .second], from: Date(timeIntervalSince1970: (f.t / 1000).rounded(.down)))
        let time = pad(c.hour ?? 0, 2) + pad(c.minute ?? 0, 2) + pad(c.second ?? 0, 2)
        return "B" + time + lat(f.lat) + lon(f.lon) + (f.gpsAlt != nil ? "A" : "V") + alt5(f.pAlt) + alt5(f.gpsAlt)
    }

    public static func lat(_ v: Double) -> String { coord(v, degDigits: 2, pos: "N", neg: "S") }
    public static func lon(_ v: Double) -> String { coord(v, degDigits: 3, pos: "E", neg: "W") }

    /// Höhe mit 5 Zeichen, unter null mit Minus ("-0012"), ohne Wert "00000".
    public static func alt5(_ v: Double?) -> String {
        guard let v = v, v.isFinite else { return "00000" }
        let n = Int(v.rounded())
        if n < 0 { return "-" + pad(min(-n, 9999), 4) }
        return pad(min(n, 99999), 5)
    }

    public static func firstFixTime(_ text: String) -> Double? { fixTimes(text).first }
    public static func lastFixTime(_ text: String) -> Double? { fixTimes(text).last }

    /// Zeiten aller ganzen B-Sätze in ms, über Mitternacht weitergezählt. Halbe Zeilen zählen nicht.
    static func fixTimes(_ text: String) -> [Double] {
        var day: Date? = nil
        var out: [Double] = []
        var prev = -1
        var add = 0.0
        for raw in text.split(whereSeparator: { $0.isNewline }) {
            let line = String(raw)
            if line.hasPrefix("HFDTE") { day = parseDate(line) ?? day; continue }
            guard line.hasPrefix("B"), line.count >= 35, let d = day else { continue }
            let ch = Array(line)
            guard let h = Int(String(ch[1...2])), let m = Int(String(ch[3...4])), let s = Int(String(ch[5...6])) else { continue }
            let sec = h * 3600 + m * 60 + s
            if prev >= 0 && sec < prev { add += 86400 }
            prev = sec
            out.append((d.timeIntervalSince1970 + add + Double(sec)) * 1000)
        }
        return out
    }

    static func parseDate(_ line: String) -> Date? {
        var rest = line.dropFirst(5)
        if rest.hasPrefix("DATE:") { rest = rest.dropFirst(5) }
        let dg = Array(rest.prefix(6))
        guard dg.count == 6, let dd = Int(String(dg[0...1])), let mm = Int(String(dg[2...3])), let yy = Int(String(dg[4...5])) else { return nil }
        return utc.date(from: DateComponents(year: 2000 + yy, month: mm, day: dd))
    }

    static func coord(_ v: Double, degDigits: Int, pos: String, neg: String) -> String {
        let total = Int((abs(v) * 60000).rounded())
        return pad(total / 60000, degDigits) + pad(total % 60000, 5) + (v < 0 ? neg : pos)
    }

    static func pad(_ n: Int, _ w: Int) -> String {
        let s = String(n)
        return s.count >= w ? s : String(repeating: "0", count: w - s.count) + s
    }

    /// Text für den Kopf: keine Steuerzeichen (sonst könnte jemand eigene Kopfzeilen einschleusen), höchstens 60 Zeichen.
    static func clean(_ s: String) -> String {
        let mapped = s.unicodeScalars.map { CharacterSet.controlCharacters.contains($0) ? " " : String($0) }.joined()
        return String(mapped.split(separator: " ").joined(separator: " ").prefix(60))
    }
}
