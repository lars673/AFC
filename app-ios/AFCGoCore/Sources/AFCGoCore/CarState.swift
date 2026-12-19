import Foundation

/// Bewegungsart vom iPhone (CoreMotion), geglättet. Noch ohne Umsetzung.
public struct CarState {
    public var hold: Double
    public init(hold: Double = 120) { self.hold = hold }
    public mutating func update(t: Double, automotive: Bool, onFoot: Bool, confident: Bool) {}
    public func automotive(at t: Double) -> Bool { false }
}
