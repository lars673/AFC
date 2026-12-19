import Foundation

/// IGC-Datei (FAI-Format): Kopf und B-Sätze. STUB
public enum IGC {
    public static func header(firstFix: Double, pilot: String, glider: String, app: String, device: String) -> String { "" }
    public static func bRecord(_ f: GoFix) -> String { "" }
    public static func lat(_ v: Double) -> String { "" }
    public static func lon(_ v: Double) -> String { "" }
    public static func alt5(_ v: Double?) -> String { "" }
    public static func firstFixTime(_ text: String) -> Double? { nil }
    public static func lastFixTime(_ text: String) -> Double? { nil }
}
