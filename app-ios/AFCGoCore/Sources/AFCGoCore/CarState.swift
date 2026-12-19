import Foundation

/// Bewegungsart vom iPhone (CoreMotion), geglättet: «im Auto» bleibt bei kurzen Halten (Ampel, Stau) 2 min bestehen,
/// endet aber sofort, wenn das iPhone Gehen, Laufen oder Velofahren meldet. Unsichere Meldungen zählen nicht.
public struct CarState {
    /// so lange (s) gilt «im Auto» nach dem letzten Fahren noch, wenn danach nur Stillstand kommt
    public var hold: Double
    private var inCar = false
    private var until = -Double.infinity

    public init(hold: Double = 120) { self.hold = hold }

    /// t in s (Systemzeit). onFoot: gehen, laufen oder Velo. confident: Vertrauen mittel oder hoch.
    public mutating func update(t: Double, automotive: Bool, onFoot: Bool, confident: Bool) {
        guard confident else { return }
        if automotive {
            inCar = true
        } else if inCar {
            inCar = false
            until = onFoot ? -Double.infinity : t + hold
        } else if onFoot {
            until = -Double.infinity
        }
    }

    public func automotive(at t: Double) -> Bool { inCar || t < until }
}
