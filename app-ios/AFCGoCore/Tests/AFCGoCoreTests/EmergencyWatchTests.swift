import XCTest
@testable import AFCGoCore

// Gleiche Fälle wie test/notfall.test.js (Web-App), damit iPhone und Browser gleich entscheiden.

private let mLat = 111_195.0
private let land = EmergencyPos(lat: 46.6861, lon: 7.8587)

private struct P { var lat: Double; var lon: Double; var alt: Double }

/// Flugstück: n Sekunden ab t0, Start p, Richtung Norden mit gs m/s, Sinken vz m/s.
private func leg(_ t0: Double, _ p: P, _ n: Int, gs: Double = 9, vz: Double? = -1.2, flying: Bool = true,
                 g: Double? = nil, dLat: Double? = nil) -> [EmergencySample] {
    var out: [EmergencySample] = []
    var lat = p.lat, alt = p.alt
    for i in 0..<n {
        lat += dLat ?? gs / mLat
        alt += vz ?? 0
        out.append(EmergencySample(t: t0 + Double(i) * 1000, lat: lat, lon: p.lon, alt: alt, vz: vz, gs: gs, g: g, flying: flying))
    }
    return out
}

private func pos(_ s: EmergencySample) -> P { P(lat: s.lat, lon: s.lon, alt: s.alt ?? 0) }

/// Anflug und Landung beim Punkt p, danach still (flying bleibt 60 s wahr wie beim FlightDetector).
private func flightTo(_ p: P, finalVz: Double = -1.2, g: Double? = nil, stillSec: Int = 120) -> [EmergencySample] {
    let a = leg(0, P(lat: p.lat - 0.02, lon: p.lon, alt: p.alt + 300), 200, gs: 9, vz: -1.2)
    let b = leg(a.last!.t + 1000, pos(a.last!), 6, gs: 9, vz: finalVz)
    let flare = leg(b.last!.t + 1000, pos(b.last!), 3, gs: 2, vz: finalVz <= -3 ? finalVz : -0.3, g: g)
    var still = leg(flare.last!.t + 1000, pos(flare.last!), stillSec, gs: 0.2, vz: 0, dLat: 0)
    for i in still.indices { still[i].flying = i < 60 }
    return a + b + flare + still
}

private func feed(_ w: EmergencyWatch, _ fx: [EmergencySample]) -> [EmergencyEvent] {
    var ev: [EmergencyEvent] = []
    for f in fx { ev += w.update(f) }
    return ev
}

private func firstAsk(_ ev: [EmergencyEvent]) -> (reason: EmergencyReason, at: Double)? {
    for e in ev { if case let .ask(r, at, _) = e { return (r, at) } }
    return nil
}

private func firstSend(_ ev: [EmergencyEvent]) -> (reason: EmergencyReason, at: Double, pos: EmergencyPos?)? {
    for e in ev { if case let .send(r, at, p) = e { return (r, at, p) } }
    return nil
}

final class EmergencyWatchTests: XCTestCase {
    func testLv95AndText() {
        // swisstopo-Beispiel: 46° 02′ 38,87″ N, 8° 43′ 49,79″ O = 2 700 000 / 1 100 000
        let c = SwissGrid.lv95(lat: 46 + 2.0 / 60 + 38.87 / 3600, lon: 8 + 43.0 / 60 + 49.79 / 3600)!
        XCTAssertLessThanOrEqual(abs(c.e - 2_700_000), 2)
        XCTAssertLessThanOrEqual(abs(c.n - 1_100_000), 2)
        XCTAssertEqual(SwissGrid.format((e: 2_632_451, n: 1_168_120)), "2'632'451 / 1'168'120")
        XCTAssertEqual(SwissGrid.wgs(lat: 46.68123, lon: 7.85432), "46,68123° N, 7,85432° O")
        XCTAssertNil(SwissGrid.lv95(lat: 40, lon: 7))
        let t = SwissGrid.sosText(name: "Lars", reason: .aufprall, pos: EmergencyPos(lat: 46.68, lon: 7.85, alt: 812),
                                  t: utcMs(2026, 7, 1, 12, 5, 0), link: "https://x/l/abc")
        XCTAssertTrue(t.contains("NOTFALL Gleitschirm: Lars. Harte Landung erkannt um 14:05."), t)
        XCTAssertNotNil(t.range(of: "LV95 2'\\d{3}'\\d{3} / 1'\\d{3}'\\d{3}", options: .regularExpression), t)
        XCTAssertTrue(t.contains("812 m ü. M."))
        XCTAssertTrue(t.contains("Live: https://x/l/abc"))
        XCTAssertTrue(t.contains("Rega 1414"))
    }

    func testNormalLandingNoQuestion() {
        let w = EmergencyWatch(landings: [land])
        XCTAssertEqual(feed(w, flightTo(P(lat: land.lat, lon: land.lon, alt: 600))), [])
        XCTAssertEqual(w.state, .watch)
    }

    func testReserveAskThenSendAfter90s() {
        let w = EmergencyWatch(landings: [land])
        let a = leg(0, P(lat: 46.66, lon: 7.85, alt: 1500), 120, gs: 9, vz: -1.2)
        let res = leg(a.last!.t + 1000, pos(a.last!), 60, gs: 3, vz: -5.2)
        var ground = leg(res.last!.t + 1000, pos(res.last!), 200, gs: 0.1, vz: 0, dLat: 0)
        for i in ground.indices { ground[i].flying = i < 60 }
        let ev = feed(w, a + res + ground)
        let ask = firstAsk(ev), send = firstSend(ev)
        XCTAssertEqual(ask?.reason, .aufprall)
        XCTAssertEqual((ask?.at ?? 0) - ground[0].t, EmergencyConfig.standard.stillMs)
        XCTAssertEqual(send?.reason, .aufprall)
        XCTAssertEqual((send?.at ?? 0) - (ask?.at ?? 0), EmergencyConfig.standard.askImpactMs)
        XCTAssertLessThan(abs((send?.pos?.lat ?? 0) - ground[0].lat), 1e-4)
        XCTAssertEqual(w.state, .sent)
        let more = leg(ground.last!.t + 1000, pos(ground.last!), 30, gs: 0.1, vz: 0, flying: false, dLat: 0)
        XCTAssertEqual(feed(w, more), [])
    }

    func testImFineClears() {
        let w = EmergencyWatch(landings: [land])
        let fx = flightTo(P(lat: land.lat, lon: land.lon, alt: 600), finalVz: -5)
        var i = -1
        for (k, f) in fx.enumerated() where i < 0 {
            if firstAsk(w.update(f)) != nil { i = k }
        }
        XCTAssertGreaterThan(i, 0)
        XCTAssertEqual(w.answer(ok: true, t: fx[i].t + 5000), [.clear])
        XCTAssertEqual(feed(w, Array(fx[(i + 1)...])), [])
        XCTAssertEqual(w.state, .watch)
    }

    func testHelpAndButtonSendAtOnce() {
        let w = EmergencyWatch(landings: [land])
        for f in flightTo(P(lat: land.lat, lon: land.lon, alt: 600), finalVz: -5) {
            if firstAsk(w.update(f)) != nil { break }
        }
        let s = firstSend(w.answer(ok: false, t: 123))
        XCTAssertEqual(s?.reason, .aufprall)
        let w2 = EmergencyWatch(landings: [])
        _ = feed(w2, leg(0, P(lat: 46.7, lon: 7.8, alt: 2000), 10))
        let k = firstSend([w2.sos(t: 5000)])
        XCTAssertEqual(k?.reason, .knopf)
        XCTAssertGreaterThan(k?.pos?.lat ?? 0, 46.7)
    }

    func testHardHit() {
        let w = EmergencyWatch(landings: [land])
        XCTAssertEqual(firstAsk(feed(w, flightTo(P(lat: land.lat, lon: land.lon, alt: 600), g: 7.5)))?.reason, .aufprall)
    }

    func testSpiralInAirNothing() {
        let w = EmergencyWatch(landings: [land])
        let sp = leg(0, P(lat: 46.64, lon: 7.85, alt: 2200), 40, gs: 16, vz: -12)
        let rest = flightTo(P(lat: land.lat, lon: land.lon, alt: 600)).map { s -> EmergencySample in
            var x = s
            x.t += 41_000
            return x
        }
        XCTAssertEqual(feed(w, sp + rest), [])
    }

    func testOutlandingLongStill() {
        let w = EmergencyWatch(landings: [land])
        var fx = flightTo(P(lat: land.lat + 0.03, lon: land.lon, alt: 900), stillSec: 30 * 60)
        // Zusammenpacken: kleine Bewegungen am Ort zählen nicht als Weggehen
        var i = 400
        while i < 900 { fx[fx.count - 1800 + i].gs = 1.0; i += 37 }
        let ev = feed(w, fx)
        let ask = firstAsk(ev), send = firstSend(ev)
        XCTAssertEqual(ask?.reason, .still)
        let stillAt = fx.firstIndex { ($0.gs ?? 9) < 1.5 }!
        XCTAssertLessThanOrEqual(abs((ask?.at ?? 0) - fx[stillAt].t - EmergencyConfig.standard.outStillMs), 1000)
        XCTAssertEqual(send?.reason, .still)
        XCTAssertEqual((send?.at ?? 0) - (ask?.at ?? 0), EmergencyConfig.standard.askStillMs)
    }

    func testOutlandingThenWalkedAway() {
        let w = EmergencyWatch(landings: [land])
        let fx = flightTo(P(lat: land.lat + 0.03, lon: land.lon, alt: 900), stillSec: 10 * 60)
        let walk = leg(fx.last!.t + 1000, pos(fx.last!), 120, gs: 1.3, vz: 0, flying: false, dLat: 1.3 / mLat)
        let stand = leg(walk.last!.t + 1000, pos(walk.last!), 30 * 60, gs: 0.1, vz: 0, flying: false, dLat: 0)
        XCTAssertEqual(feed(w, fx + walk + stand), [])
    }

    func testCarNeverFlyingNothing() {
        let w = EmergencyWatch(landings: [land])
        let car = leg(0, P(lat: 46.6, lon: 7.8, alt: 1200), 60, gs: 25, vz: -3.5, flying: false)
        let stop = leg(car.last!.t + 1000, pos(car.last!), 300, gs: 0, vz: 0, flying: false, dLat: 0)
        XCTAssertEqual(feed(w, car + stop), [])
    }

    func testWithoutVarioHeightLossCounts() {
        let w = EmergencyWatch(landings: [land])
        let fx = flightTo(P(lat: land.lat, lon: land.lon, alt: 600), finalVz: -5).map { s -> EmergencySample in
            var x = s
            x.vz = nil
            return x
        }
        XCTAssertEqual(firstAsk(feed(w, fx))?.reason, .aufprall)
    }

    func testBusyHoldsRecordingOnlyWhenNeeded() {
        let w = EmergencyWatch(landings: [land])
        _ = feed(w, flightTo(P(lat: land.lat, lon: land.lon, alt: 600)))
        XCTAssertFalse(w.busy, "normale Landung: Aufnahme darf wie immer aufhören")
        let w2 = EmergencyWatch(landings: [land])
        _ = feed(w2, flightTo(P(lat: land.lat + 0.03, lon: land.lon, alt: 900), stillSec: 10 * 60))
        XCTAssertTrue(w2.busy, "Aussenlandung unter Beobachtung")
        _ = w2.answer(ok: true, t: 1e9)
        XCTAssertFalse(w2.busy)
    }
}
