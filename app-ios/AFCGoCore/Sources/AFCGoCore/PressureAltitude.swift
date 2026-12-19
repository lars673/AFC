import Foundation

/// Druckhöhe nach Standardatmosphäre (ISA), wie sie in IGC-Dateien steht.
public enum PressureAltitude {
    /// hPa -> m. qnh = Druck auf Meereshöhe (Standard 1013.25 hPa).
    public static func meters(hPa: Double, qnh: Double = 1013.25) -> Double {
        guard hPa > 0, qnh > 0 else { return 0 }
        return 44330.8 * (1 - pow(hPa / qnh, 0.190263))
    }
}

/// Beste Höhe: Druckhöhe (ruhig, schnell) mit einem Versatz, der langsam an die GPS-Höhe angeglichen wird.
/// Ohne Barometer gilt die GPS-Höhe, wenn sie genau genug ist.
public struct AltitudeFusion {
    public private(set) var offset: Double? = nil
    private var lastGPS: Double? = nil
    private var n = 0
    private let tau: Double
    private let maxVAcc: Double

    /// tau: Zeitkonstante in s für das Angleichen; maxVAcc: GPS-Höhen mit grösserer vertikaler Ungenauigkeit (m) zählen nicht.
    public init(tau: Double = 60, maxVAcc: Double = 25) {
        self.tau = tau
        self.maxVAcc = maxVAcc
    }

    /// t in s. Gibt die beste Höhe in m oder nil, wenn es keine brauchbare gibt.
    public mutating func update(t: Double, pAlt: Double?, gpsAlt: Double?, vAcc: Double?) -> Double? {
        var good: Double? = nil
        if let g = gpsAlt, g.isFinite, let a = vAcc, a > 0, a <= maxVAcc { good = g }
        guard let p = pAlt, p.isFinite else { return good }
        if let g = good {
            let d = g - p
            n += 1
            if let o = offset {
                let dt = max(0, t - (lastGPS ?? t))
                let w = max(1 / Double(n), min(0.3, dt / tau))
                offset = o + (d - o) * w
            } else {
                offset = d
            }
            lastGPS = t
        }
        return p + (offset ?? 0)
    }
}
