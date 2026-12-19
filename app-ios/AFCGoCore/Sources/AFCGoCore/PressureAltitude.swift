import Foundation

/// Druckhöhe nach Standardatmosphäre (ISA). STUB
public enum PressureAltitude {
    public static func meters(hPa: Double, qnh: Double = 1013.25) -> Double { 0 }
}

/// Beste Höhe: Druckhöhe, an die GPS-Höhe angeglichen. STUB
public struct AltitudeFusion {
    public init(tau: Double = 60) {}
    public mutating func update(t: Double, pAlt: Double?, gpsAlt: Double?, vAcc: Double?) -> Double? { pAlt }
}
