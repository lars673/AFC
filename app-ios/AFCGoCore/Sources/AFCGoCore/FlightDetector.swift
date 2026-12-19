import Foundation

public enum GoPhase: String, Codable { case ground, flying, landed }

/// Start und Landung erkennen. STUB
public struct FlightDetector {
    public struct Sample {
        public var t: Double
        public var gs: Double?
        public var vz: Double?
        public var alt: Double?
        public var trk: Double?
        public var automotive: Bool
        public init(t: Double, gs: Double?, vz: Double?, alt: Double?, trk: Double?, automotive: Bool = false) {
            self.t = t; self.gs = gs; self.vz = vz; self.alt = alt; self.trk = trk; self.automotive = automotive
        }
    }
    public enum Event: Equatable {
        case takeoff(at: Double)
        case landed(at: Double)
        case relaunch(at: Double)
        case closed(takeoffAt: Double, landedAt: Double)
        case stop
    }
    public private(set) var phase: GoPhase = .ground
    public private(set) var takeoffAt: Double? = nil
    public private(set) var landedAt: Double? = nil
    public init() {}
    public mutating func update(_ s: Sample) -> [Event] { [] }
}
