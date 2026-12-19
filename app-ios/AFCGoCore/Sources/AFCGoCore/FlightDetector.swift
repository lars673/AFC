import Foundation

public enum GoPhase: String, Codable { case ground, flying, landed }

/// Start und Landung aus den Fixen erkennen (1 Hz).
///
/// Start: über 15 km/h während 10 s (ein einzelner langsamer Fix unterbricht nicht), oder 30 m Höhe verloren oder
/// kreisend gewonnen mit Gleitschirm-Fahrt über Grund. Nie im Auto (Bewegungsart) und nie über 120 km/h.
/// Gerade aus und steigend (Gondel, Luftseilbahn, Sessellift) schiebt den Start auf, bis die Fahrt wie ein Flug aussieht.
/// Wer kreist wie ein Gleitschirm (1,5 Kreise in einer Minute, 25 m Höhenunterschied), fliegt, auch wenn das iPhone
/// fälschlich «Auto» meldet: lieber ein Flug zu viel im Flugbuch als ein verlorener.
/// Landung: 60 s fast still (unter 1,5 m/s, Steigen unter ±0,3 m/s). Der Flug schliesst 3 min nach der Landung;
/// wer vorher wieder startet (Toplandung), bleibt im selben Flug. Die Aufnahme stoppt 15 min nach der Landung
/// oder nach 3 h ohne Start.
public struct FlightDetector {
    public struct Config {
        public var takeoffSpeed = 15.0 / 3.6
        public var takeoffSeconds = 10.0
        public var maxSpeed = 33.0
        public var liftClimb = 0.5
        public var straight = 0.97
        public var altChange = 30.0
        public var altWindow = 60.0
        public var altSpeed = 2.5
        public var landSpeed = 1.5
        public var landVz = 0.3
        public var landSeconds = 60.0
        public var closeSeconds = 180.0
        public var stopAfterFlight = 15.0 * 60
        public var stopWithoutFlight = 3.0 * 3600
        public var circleTurn = 540.0
        public var circleWindow = 60.0
        public var circleAltWindow = 120.0
        public var circleAltRange = 25.0
        public init() {}
    }

    /// t in ms, gs/vz in m/s, alt in m, trk in Grad; automotive: die letzte sichere Bewegungsart war «im Auto».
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

    private let c: Config
    private var buf: [Sample] = []
    private var fastSince: Double? = nil
    private var fastN = 0, fastOk = 0, slowRun = 0
    private var rawSince: Double? = nil
    private var rawSlow = 0
    private var stillSince: Double? = nil
    private var stillN = 0, stillOk = 0, busyRun = 0
    private var sessionStart: Double? = nil
    private var lastLanded: Double? = nil
    private var stopped = false

    public init(config: Config = Config()) { c = config }

    public mutating func update(_ s: Sample) -> [Event] {
        if let last = buf.last, s.t <= last.t { return [] }
        if sessionStart == nil { sessionStart = s.t }
        buf.append(s)
        if let i = buf.firstIndex(where: { $0.t >= s.t - 130_000 }), i > 0 { buf.removeFirst(i) }
        trackFast(s)
        trackRaw(s)
        trackStill(s)
        var out: [Event] = []
        switch phase {
        case .ground:
            if let at = takeoffTime(s) {
                phase = .flying; takeoffAt = at; landedAt = nil
                resetStill()
                out.append(.takeoff(at: at))
            } else if !stopped && shouldStop(s.t) {
                stopped = true
                out.append(.stop)
            }
        case .flying:
            if let at = landingTime(s) {
                phase = .landed; landedAt = at
                resetFast()
                out.append(.landed(at: at))
            }
        case .landed:
            if let at = takeoffTime(s) {
                phase = .flying; landedAt = nil
                resetStill()
                out.append(.relaunch(at: at))
            } else if let ld = landedAt, s.t - ld >= c.closeSeconds * 1000 {
                out.append(.closed(takeoffAt: takeoffAt ?? ld, landedAt: ld))
                lastLanded = ld
                phase = .ground; takeoffAt = nil; landedAt = nil
                resetFast()
            }
        }
        return out
    }

    // MARK: Start

    private func isFast(_ s: Sample) -> Bool {
        guard let g = s.gs, !s.automotive else { return false }
        return g >= c.takeoffSpeed && g <= c.maxSpeed
    }

    private mutating func trackFast(_ s: Sample) {
        if isFast(s) {
            if fastSince == nil { fastSince = s.t; fastN = 0; fastOk = 0 }
            slowRun = 0
            fastN += 1; fastOk += 1
        } else {
            slowRun += 1
            if slowRun >= 2 || s.automotive || (s.gs ?? 0) > c.maxSpeed { resetFast() } else if fastSince != nil { fastN += 1 }
        }
    }

    private mutating func resetFast() { fastSince = nil; fastN = 0; fastOk = 0; slowRun = 0 }

    /// Schnelle Fahrt ohne Rücksicht auf die Bewegungsart: gibt beim Kreisen die Startzeit.
    private mutating func trackRaw(_ s: Sample) {
        if let g = s.gs, g >= c.takeoffSpeed, g <= c.maxSpeed {
            if rawSince == nil { rawSince = s.t }
            rawSlow = 0
        } else {
            rawSlow += 1
            if rawSlow >= 2 || (s.gs ?? 0) > c.maxSpeed { rawSince = nil; rawSlow = 0 }
        }
    }

    private func takeoffTime(_ s: Sample) -> Double? {
        if !s.automotive {
            if let since = fastSince, isFast(s), s.t - since >= c.takeoffSeconds * 1000,
               Double(fastOk) >= 0.9 * Double(fastN), !liftRide(s.t) {
                return since
            }
            if let at = altTakeoff(s) { return at }
        }
        return circlingFlight(s.t)
    }

    /// Kreist wie ein Gleitschirm: in den letzten 60 s mindestens 1,5 Kreise in eine Richtung mit Fahrt und in den
    /// letzten 120 s mindestens 25 m Höhenunterschied. Das kann kein Auto (Parkhaus: zu wenig Höhe, Kehren: wechselnde Richtung).
    private func circlingFlight(_ now: Double) -> Double? {
        let w = recent(now, c.circleWindow).filter { x in
            guard let g = x.gs else { return false }
            return g >= c.altSpeed && g <= c.maxSpeed
        }
        guard Double(w.count) >= c.circleWindow * 0.5, let first = w.first else { return nil }
        var turn = 0.0
        var prev: Double? = nil
        for x in w {
            guard let t = x.trk else { continue }
            if let p = prev { turn += wrap(t - p) }
            prev = t
        }
        guard abs(turn) >= c.circleTurn else { return nil }
        let alts = recent(now, c.circleAltWindow).compactMap { $0.alt }
        guard let lo = alts.min(), let hi = alts.max(), hi - lo >= c.circleAltRange else { return nil }
        return rawSince ?? first.t
    }

    /// Richtungsänderung auf -180..<180 Grad
    private func wrap(_ d: Double) -> Double {
        let m = (d + 180).truncatingRemainder(dividingBy: 360)
        return (m < 0 ? m + 360 : m) - 180
    }

    /// Gerade aus und steigend: Bahn oder Lift, noch kein Flug.
    private func liftRide(_ now: Double) -> Bool {
        let w = recent(now, 10)
        let vzs = w.compactMap { $0.vz }
        guard vzs.count >= 5 else { return false }
        guard vzs.reduce(0, +) / Double(vzs.count) >= c.liftClimb else { return false }
        return straightness(w.filter { ($0.gs ?? 0) >= 1 }) >= c.straight
    }

    /// 30 m Höhe verloren (abgeflogen) oder kreisend gewonnen, mit Gleitschirm-Fahrt in den letzten 20 s.
    private func altTakeoff(_ s: Sample) -> Double? {
        guard let a = s.alt else { return nil }
        let moving = recent(s.t, 20).filter { x in
            guard let g = x.gs, !x.automotive else { return false }
            return g >= c.altSpeed && g <= c.maxSpeed
        }
        guard moving.count >= 10 else { return nil }
        var maxA = -Double.infinity, maxT = s.t, minA = Double.infinity, minT = s.t
        for x in recent(s.t, c.altWindow) {
            guard let h = x.alt else { continue }
            if h >= maxA { maxA = h; maxT = x.t }
            if h <= minA { minA = h; minT = x.t }
        }
        if maxA - a >= c.altChange { return maxT }
        if a - minA >= c.altChange && straightness(moving) < 0.9 { return minT }
        return nil
    }

    // MARK: Landung

    private func isStill(_ s: Sample) -> Bool {
        let slow = (s.gs ?? 0) < c.landSpeed
        let calm = s.vz.map { abs($0) < c.landVz } ?? true
        return slow && calm
    }

    private mutating func trackStill(_ s: Sample) {
        if isStill(s) {
            if stillSince == nil { stillSince = s.t; stillN = 0; stillOk = 0 }
            busyRun = 0
            stillN += 1; stillOk += 1
        } else {
            busyRun += 1
            if busyRun >= 2 { resetStill() } else if stillSince != nil { stillN += 1 }
        }
    }

    private mutating func resetStill() { stillSince = nil; stillN = 0; stillOk = 0; busyRun = 0 }

    private func landingTime(_ s: Sample) -> Double? {
        guard let since = stillSince, isStill(s), s.t - since >= c.landSeconds * 1000,
              Double(stillOk) >= 0.9 * Double(stillN) else { return nil }
        return since
    }

    // MARK: Hilfen

    private func shouldStop(_ now: Double) -> Bool {
        if let l = lastLanded { return now - l >= c.stopAfterFlight * 1000 }
        if let s0 = sessionStart { return now - s0 >= c.stopWithoutFlight * 1000 }
        return false
    }

    private func recent(_ now: Double, _ seconds: Double) -> ArraySlice<Sample> {
        let from = now - seconds * 1000
        let i = buf.firstIndex { $0.t > from } ?? buf.endIndex
        return buf[i...]
    }

    /// Länge des mittleren Richtungsvektors: 1 = genau gerade aus, 0 = in alle Richtungen (Kreise).
    private func straightness<S: Sequence>(_ w: S) -> Double where S.Element == Sample {
        var x = 0.0, y = 0.0, n = 0.0
        for s in w {
            guard let t = s.trk else { continue }
            let a = t * .pi / 180
            x += cos(a); y += sin(a); n += 1
        }
        guard n >= 3 else { return 0 }
        return (x * x + y * y).squareRoot() / n
    }
}
