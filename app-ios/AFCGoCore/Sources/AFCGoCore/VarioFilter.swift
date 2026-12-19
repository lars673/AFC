import Foundation

/// Steigen aus der Druckhöhe (Kalman-Filter). STUB
public struct VarioFilter {
    public init(accelNoise: Double = 0.6, measNoise: Double = 0.35) {}
    public mutating func update(t: Double, alt: Double) -> (alt: Double, vz: Double) { (alt, 0) }
}
