import Foundation

/// Steigen aus der Druckhöhe: Kalman-Filter mit Höhe und Steigen als Zustand.
/// accelNoise: wie schnell sich das Steigen ändern darf (m/s²), measNoise: Rauschen der Druckhöhe (m).
public struct VarioFilter {
    private let q: Double
    private let r: Double
    private let maxGap: Double
    private var h = 0.0
    private var v = 0.0
    private var p00 = 0.0, p01 = 0.0, p10 = 0.0, p11 = 0.0
    private var lastT: Double? = nil

    public init(accelNoise: Double = 0.6, measNoise: Double = 0.6, maxGap: Double = 10) {
        q = accelNoise * accelNoise
        r = measNoise * measNoise
        self.maxGap = maxGap
    }

    public var alt: Double { h }
    public var vz: Double { v }

    /// t in s (steigend). Nach einer Lücke über maxGap beginnt der Filter neu; gleiche oder ältere Zeit wird übergangen.
    public mutating func update(t: Double, alt z: Double) -> (alt: Double, vz: Double) {
        guard z.isFinite, t.isFinite else { return (h, v) }
        guard let last = lastT, t - last <= maxGap else {
            restart(t: t, alt: z)
            return (h, v)
        }
        let dt = t - last
        guard dt > 0 else { return (h, v) }
        lastT = t
        h += v * dt
        let dt2 = dt * dt, dt3 = dt2 * dt, dt4 = dt3 * dt
        let a00 = p00 + dt * (p10 + p01) + dt2 * p11 + q * dt4 / 4
        let a01 = p01 + dt * p11 + q * dt3 / 2
        let a10 = p10 + dt * p11 + q * dt3 / 2
        let a11 = p11 + q * dt2
        let s = a00 + r
        let k0 = a00 / s, k1 = a10 / s
        let y = z - h
        h += k0 * y
        v += k1 * y
        p00 = (1 - k0) * a00
        p01 = (1 - k0) * a01
        p10 = a10 - k1 * a00
        p11 = a11 - k1 * a01
        return (h, v)
    }

    private mutating func restart(t: Double, alt z: Double) {
        lastT = t
        h = z
        v = 0
        p00 = r; p01 = 0; p10 = 0; p11 = 4
    }
}
