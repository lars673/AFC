import XCTest
@testable import AFCGoCore

final class IGCWriterTests: XCTestCase {
    func testBRecordFormat() {
        let f = GoFix(t: utcMs(2026, 7, 12, 9, 30, 5), lat: 46.7114722, lon: 7.7779083, alt: 1950, gpsAlt: 1956.4, pAlt: 1932.6, vz: 0, gs: 0, trk: 0, acc: 5)
        XCTAssertEqual(IGC.bRecord(f), "B0930054642688N00746674EA0193301956")
        XCTAssertEqual(IGC.bRecord(f).count, 35)
    }

    func testSouthWestAndAltitudes() {
        let f = GoFix(t: utcMs(2026, 1, 2, 23, 59, 59), lat: -33.5, lon: -70.25, pAlt: -12.4)
        XCTAssertEqual(IGC.bRecord(f), "B2359593330000S07015000WV-001200000", "ohne GPS-Höhe: V")
        XCTAssertEqual(IGC.alt5(123456), "99999")
        XCTAssertEqual(IGC.alt5(nil), "00000")
        XCTAssertEqual(IGC.alt5(-12345), "-9999")
        XCTAssertEqual(IGC.lat(46.9999999), "4700000N", "Minuten runden über den Grad")
    }

    func testHeader() {
        let h = IGC.header(firstFix: utcMs(2026, 7, 12, 9, 29, 5), pilot: "Lars\r\nHFXXX:böse", glider: "Advance Iota DLS", app: "1.0 (7)", device: "iPhone15,2")
        let lines = h.components(separatedBy: "\r\n")
        XCTAssertTrue(h.hasSuffix("\r\n"))
        XCTAssertTrue(lines[0].hasPrefix("AXAF"))
        XCTAssertTrue(lines.contains("HFDTEDATE:120726,01"))
        XCTAssertTrue(lines.contains("HFPLTPILOTINCHARGE:Lars HFXXX:böse"))
        XCTAssertTrue(lines.contains("HFGTYGLIDERTYPE:Advance Iota DLS"))
        XCTAssertTrue(lines.contains("HFALGALTGPS:GEO"))
        XCTAssertTrue(lines.contains("HFALPALTPRESSURE:ISA"))
        XCTAssertFalse(lines.contains { $0.hasPrefix("HFXXX") }, "kein eingeschleuster Kopf")
    }

    func testFixTimesAcrossMidnightAndTornLine() {
        let text = IGC.header(firstFix: utcMs(2026, 7, 12, 23, 59, 58), pilot: "", glider: "", app: "1", device: "x")
            + "B2359584642688N00746674EA0193301956\r\n"
            + "B0000014642688N00746674EA0193301956\r\n"
            + "B00000"
        XCTAssertEqual(IGC.firstFixTime(text), utcMs(2026, 7, 12, 23, 59, 58))
        XCTAssertEqual(IGC.lastFixTime(text), utcMs(2026, 7, 13, 0, 0, 1))
        XCTAssertNil(IGC.lastFixTime("AXAF\r\nHFDTEDATE:120726,01\r\n"))
    }
}

final class PressureAltitudeTests: XCTestCase {
    func testISA() {
        XCTAssertEqual(PressureAltitude.meters(hPa: 1013.25), 0, accuracy: 0.01)
        XCTAssertEqual(PressureAltitude.meters(hPa: 900), 988.5, accuracy: 1.0)
        XCTAssertEqual(PressureAltitude.meters(hPa: 500), 5574, accuracy: 3)
        XCTAssertEqual(PressureAltitude.meters(hPa: 950, qnh: 950), 0, accuracy: 0.01)
    }
}

final class AltitudeFusionTests: XCTestCase {
    func testFollowsGPSOffsetAndIgnoresBadFixes() {
        var f = AltitudeFusion()
        XCTAssertEqual(f.update(t: 0, pAlt: 1000, gpsAlt: nil, vAcc: nil), 1000, "ohne GPS: Druckhöhe")
        var noise = Noise(seed: 3)
        var last: Double? = nil
        for i in 1...180 {
            last = f.update(t: Double(i), pAlt: 1000, gpsAlt: 1120 + noise.next() * 10, vAcc: 8)
        }
        XCTAssertEqual(last ?? 0, 1120, accuracy: 3)
        for i in 181...240 {
            last = f.update(t: Double(i), pAlt: 1000, gpsAlt: 1500, vAcc: 60)
        }
        XCTAssertEqual(last ?? 0, 1120, accuracy: 3, "ungenaue GPS-Höhe verschiebt nichts")
        XCTAssertEqual(f.update(t: 241, pAlt: 1050, gpsAlt: nil, vAcc: nil) ?? 0, 1170, accuracy: 3, "Steigen kommt sofort aus dem Luftdruck")
    }

    func testWithoutBarometerUsesGPS() {
        var f = AltitudeFusion()
        XCTAssertEqual(f.update(t: 0, pAlt: nil, gpsAlt: 1500, vAcc: 10), 1500)
        XCTAssertNil(f.update(t: 1, pAlt: nil, gpsAlt: 1500, vAcc: 90))
    }
}

final class VarioFilterTests: XCTestCase {
    private func run(hz: Double, seconds: Double = 60, noiseAmp: Double = 0.6) -> [(t: Double, vz: Double)] {
        var v = VarioFilter()
        var noise = Noise(seed: 7)
        var alt = 1000.0
        var out: [(t: Double, vz: Double)] = []
        let n = Int(seconds * hz)
        for i in 0...n {
            let t = Double(i) / hz
            if t > 20 { alt += 2 / hz }
            let r = v.update(t: t, alt: alt + noise.next() * noiseAmp)
            out.append((t: t, vz: r.vz))
        }
        return out
    }

    func testFollowsTwoMetersClimbAtOneHertz() {
        let out = run(hz: 1)
        let still = out.filter { $0.t >= 5 && $0.t <= 20 }.map { abs($0.vz) }
        XCTAssertLessThan(still.max() ?? 9, 0.3, "still: kein Steigen")
        let first = out.first { $0.t > 20 && $0.vz >= 1.5 }
        XCTAssertNotNil(first)
        XCTAssertLessThanOrEqual((first?.t ?? 99) - 20, 4, "folgt innert 4 s")
        for p in out where p.t >= 30 { XCTAssertEqual(p.vz, 2, accuracy: 0.35, "t=\(p.t)") }
    }

    func testFollowsTwoMetersClimbAtTenHertz() {
        let out = run(hz: 10)
        let first = out.first { $0.t > 20 && $0.vz >= 1.5 }
        XCTAssertLessThanOrEqual((first?.t ?? 99) - 20, 4)
        for p in out where p.t >= 30 { XCTAssertEqual(p.vz, 2, accuracy: 0.25, "t=\(p.t)") }
    }

    func testGapResetsAndSameTimeIsIgnored() {
        var v = VarioFilter()
        _ = v.update(t: 0, alt: 1000)
        _ = v.update(t: 1, alt: 1002)
        let r = v.update(t: 100, alt: 500)
        XCTAssertEqual(r.vz, 0, accuracy: 0.001)
        XCTAssertEqual(r.alt, 500, accuracy: 0.001)
        let same = v.update(t: 100, alt: 520)
        XCTAssertEqual(same.alt, 500, accuracy: 0.001)
    }
}
