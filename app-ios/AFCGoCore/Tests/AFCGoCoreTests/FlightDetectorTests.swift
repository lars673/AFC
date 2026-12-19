import XCTest
@testable import AFCGoCore

/// Proben mit 1 Hz in den Detektor geben und die Ereignisse mit ihrer Zeit (s) sammeln.
private struct Run {
    var d = FlightDetector()
    var t = 0.0
    var alt = 1500.0
    var trk = 0.0
    var events: [(t: Double, e: FlightDetector.Event)] = []

    /// gs m/s, vz m/s, turn Grad pro Sekunde, wiggle: Steigen wechselt jede Sekunde das Vorzeichen (Vario-Zappeln)
    mutating func feed(_ seconds: Int, gs: Double, vz: Double = 0, trk: Double? = nil, turn: Double = 0, wiggle: Double = 0, automotive: Bool = false, spikeAt: Int? = nil) {
        if let start = trk { self.trk = start }
        for i in 0..<seconds {
            t += 1
            let w = wiggle == 0 ? 0 : (i % 2 == 0 ? wiggle : -wiggle)
            let v = vz + w
            alt += v
            self.trk = (self.trk + turn).truncatingRemainder(dividingBy: 360)
            let g = (spikeAt == i) ? 2.5 : gs
            let s = FlightDetector.Sample(t: t * 1000, gs: g, vz: v, alt: alt, trk: self.trk, automotive: automotive)
            for e in d.update(s) { events.append((t: t, e: e)) }
        }
    }

    func times(_ match: (FlightDetector.Event) -> Bool) -> [Double] { events.filter { match($0.e) }.map { $0.t } }
}

private func isTakeoff(_ e: FlightDetector.Event) -> Bool { if case .takeoff = e { return true }; return false }
private func isLanded(_ e: FlightDetector.Event) -> Bool { if case .landed = e { return true }; return false }
private func isClosed(_ e: FlightDetector.Event) -> Bool { if case .closed = e { return true }; return false }

final class FlightDetectorTests: XCTestCase {
    func testTakeoffAfterTenSecondsAbove15kmh() {
        var r = Run()
        r.feed(30, gs: 0)
        r.feed(10, gs: 5, vz: -1, trk: 180)
        XCTAssertTrue(r.events.isEmpty, "nach 10 Proben (9 s) noch kein Start: \(r.events)")
        r.feed(2, gs: 5, vz: -1)
        XCTAssertEqual(r.events.first?.t, 41)
        XCTAssertEqual(r.events.first?.e, .takeoff(at: 31_000), "Startzeit = erste schnelle Probe")
        XCTAssertEqual(r.d.phase, .flying)
        XCTAssertEqual(r.d.takeoffAt, 31_000)
    }

    func testBelow15kmhNeverTakesOff() {
        var r = Run()
        r.feed(300, gs: 4.0, vz: 0, trk: 90)
        XCTAssertTrue(r.events.isEmpty)
    }

    func testSingleSlowSampleDoesNotRestartTheCount() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(6, gs: 6, vz: -1, trk: 200)
        r.feed(1, gs: 1)
        r.feed(6, gs: 6, vz: -1)
        XCTAssertEqual(r.events.first?.e, .takeoff(at: 6_000))
        XCTAssertEqual(r.events.first?.t, 16)
    }

    func testNoTakeoffInCar() {
        var r = Run()
        r.feed(600, gs: 16.7, vz: 0.5, trk: 90, turn: 3, automotive: true)
        XCTAssertTrue(r.events.isEmpty, "Auto mit 60 km/h: \(r.events)")
        XCTAssertEqual(r.d.phase, .ground)
        var r2 = Run()
        r2.feed(300, gs: 36, vz: 0, trk: 90, turn: 1)
        XCTAssertTrue(r2.events.isEmpty, "130 km/h ist kein Gleitschirm")
    }

    func testCirclingFlightIsRecordedEvenIfTheIPhoneThinksItIsInACar() {
        var r = Run()
        r.feed(30, gs: 0)
        r.feed(120, gs: 9, vz: -1, trk: 0, automotive: true)          // Gleitflug, das iPhone meldet fälschlich «Auto»
        XCTAssertTrue(r.events.isEmpty, "gerade aus mit «Auto»: noch kein Start \(r.events)")
        r.feed(60, gs: 8, vz: 1.5, turn: 20, automotive: true)        // kreist im Aufwind
        XCTAssertEqual(r.times(isTakeoff).count, 1, "\(r.events)")
        XCTAssertEqual(r.events.first?.e, .takeoff(at: 31_000), "Start beim ersten schnellen Fix")
    }

    func testParkingGarageMountainRoadAndMotorwayInACarAreNoFlight() {
        var r = Run()
        r.feed(90, gs: 3, vz: 0.1, trk: 0, turn: -12, automotive: true)   // Parkhaus-Spirale
        for _ in 0..<10 {                                                  // Passstrasse mit Kehren
            r.feed(15, gs: 10, vz: 1.0, turn: 12, automotive: true)
            r.feed(15, gs: 10, vz: 1.0, turn: -12, automotive: true)
        }
        r.feed(300, gs: 25, vz: 0, turn: 0, automotive: true)             // Autobahn
        XCTAssertTrue(r.events.isEmpty, "\(r.events)")
    }

    func testNoTakeoffInCableCarOrAtTheTopStation() {
        var r = Run()
        r.feed(20 * 60, gs: 3, vz: 0.8, trk: 140)       // Gondel, langsam steigend, gerade
        r.feed(5 * 60, gs: 7, vz: 4, trk: 160)          // Luftseilbahn
        r.feed(5, gs: 0.3, vz: 0, turn: 36)             // Bergstation, Kabine dreht
        r.feed(5 * 60, gs: 1.2, vz: 0.1, turn: 25)      // zu Fuss zum Start
        XCTAssertTrue(r.events.isEmpty, "\(r.events)")
    }

    func testStraightClimbAfterLaunchIsPostponedNotLost() {
        var r = Run()
        r.feed(10, gs: 0)
        r.feed(25, gs: 6, vz: 1.0, trk: 250)            // am Hang gerade aus, steigt (Hangaufwind)
        XCTAssertTrue(r.events.isEmpty)
        r.feed(15, gs: 6, vz: 1.0, turn: 20)            // dreht ab
        XCTAssertEqual(r.events.first?.e, .takeoff(at: 11_000), "Start bleibt beim ersten schnellen Fix")
    }

    func testStrongWindLaunchByDescent() {
        var r = Run()
        r.feed(30, gs: 0)
        r.feed(40, gs: 2.8, vz: -1.1, trk: 0)           // Gegenwind 25 km/h: nur 10 km/h über Grund
        XCTAssertEqual(r.times(isTakeoff).count, 1)
        XCTAssertLessThanOrEqual(r.times(isTakeoff).first ?? 99, 30 + 29)
        if case .takeoff(let at)? = r.events.first?.e { XCTAssertEqual(at, 30_000, accuracy: 1_000) } else { XCTFail("\(r.events)") }
    }

    func testTurningClimbInStrongWindTakesOff() {
        var r = Run()
        r.feed(30, gs: 0)
        r.feed(60, gs: 2.6, vz: 1.2, trk: 0, turn: 25)  // kreist nach dem Start, wenig Fahrt über Grund
        XCTAssertEqual(r.times(isTakeoff).count, 1)
    }

    func testLandingAfterSixtySecondsStill() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(300, gs: 9, vz: -1.2, trk: 90, turn: 2)
        r.feed(59, gs: 0.2, vz: 0, wiggle: 0.1)
        XCTAssertTrue(r.times(isLanded).isEmpty, "nach 59 s noch nicht gelandet")
        r.feed(3, gs: 0.2, vz: 0, wiggle: 0.1)
        XCTAssertEqual(r.times(isLanded).first ?? 0, 305 + 60, accuracy: 1)
        if case .landed(let at)? = r.events.first(where: { isLanded($0.e) })?.e { XCTAssertEqual(at, 306_000, accuracy: 1_000) } else { XCTFail("\(r.events)") }
        XCTAssertEqual(r.d.phase, .landed)
    }

    func testLandingToleratesGPSSpikes() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(120, gs: 9, vz: -1.2, trk: 90)
        r.feed(90, gs: 0.3, vz: 0, wiggle: 0.08, spikeAt: 30)
        XCTAssertEqual(r.times(isLanded).count, 1)
    }

    func testHoveringInRidgeLiftIsNotALanding() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(60, gs: 9, vz: -1, trk: 270)
        r.feed(5 * 60, gs: 0.8, vz: 0.05, turn: 3, wiggle: 0.6)   // steht im starken Wind am Hang, Vario zappelt
        XCTAssertTrue(r.times(isLanded).isEmpty, "\(r.events)")
        XCTAssertEqual(r.d.phase, .flying)
    }

    func testFlightClosesThreeMinutesAfterLanding() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(300, gs: 9, vz: -1.2, trk: 90)
        r.feed(4 * 60, gs: 0.1, vz: 0, wiggle: 0.05)
        let closed = r.events.filter { isClosed($0.e) }
        XCTAssertEqual(closed.count, 1)
        XCTAssertEqual(closed.first?.t ?? 0, 306 + 180, accuracy: 1)
        if case .closed(let to, let ld)? = closed.first?.e {
            XCTAssertEqual(to, 6_000)
            XCTAssertEqual(ld, 306_000, accuracy: 1_000)
        }
        XCTAssertEqual(r.d.phase, .ground)
        XCTAssertNil(r.d.takeoffAt)
    }

    func testToplandingAndRelaunchStaysOneFlight() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(200, gs: 9, vz: -1, trk: 90)
        r.feed(160, gs: 0.1, vz: 0, wiggle: 0.05)        // Toplandung, 160 s am Boden
        XCTAssertEqual(r.times(isLanded).count, 1)
        r.feed(15, gs: 7, vz: -1, trk: 200)               // wieder gestartet
        XCTAssertTrue(r.events.contains { if case .relaunch = $0.e { return true }; return false })
        XCTAssertTrue(r.times(isClosed).isEmpty)
        r.feed(300, gs: 9, vz: -1, trk: 200, turn: 1)
        r.feed(4 * 60, gs: 0.1, vz: 0, wiggle: 0.05)
        let closed = r.events.filter { isClosed($0.e) }
        XCTAssertEqual(closed.count, 1, "ein Flug")
        if case .closed(let to, _)? = closed.first?.e { XCTAssertEqual(to, 6_000) }
    }

    func testRecordingStopsFifteenMinutesAfterLandingOrThreeHoursWithoutFlight() {
        var r = Run()
        r.feed(5, gs: 0)
        r.feed(120, gs: 9, vz: -1, trk: 90)
        r.feed(16 * 60, gs: 0.2, vz: 0, wiggle: 0.05)
        let stops = r.times { $0 == .stop }
        XCTAssertEqual(stops.count, 1)
        XCTAssertEqual(stops.first ?? 0, 126 + 15 * 60, accuracy: 2)

        var r2 = Run()
        r2.feed(3 * 3600 + 5, gs: 1.0, vz: 0, turn: 10)   // wandert herum, startet nie
        XCTAssertEqual(r2.times { $0 == .stop }.first ?? 0, 3 * 3600, accuracy: 2)
    }
}

final class CarStateTests: XCTestCase {
    func testCarHoldsThroughShortStopsAndEndsWhenWalking() {
        var c = CarState()
        XCTAssertFalse(c.automotive(at: 0))
        c.update(t: 10, automotive: true, onFoot: false, confident: true)
        XCTAssertTrue(c.automotive(at: 11))
        c.update(t: 100, automotive: false, onFoot: false, confident: true)   // Ampel: steht still
        XCTAssertTrue(c.automotive(at: 219), "kurzer Halt bleibt «Auto»")
        XCTAssertFalse(c.automotive(at: 221), "nach 2 min Stillstand nicht mehr")
        c.update(t: 300, automotive: true, onFoot: false, confident: true)
        c.update(t: 400, automotive: false, onFoot: true, confident: true)    // ausgestiegen, geht
        XCTAssertFalse(c.automotive(at: 401), "Gehen beendet «Auto» sofort")
    }

    func testUnsureReportsAreIgnored() {
        var c = CarState()
        c.update(t: 0, automotive: true, onFoot: false, confident: false)
        XCTAssertFalse(c.automotive(at: 1))
        c.update(t: 1, automotive: true, onFoot: false, confident: true)
        c.update(t: 2, automotive: false, onFoot: true, confident: false)
        XCTAssertTrue(c.automotive(at: 3))
    }
}
