import XCTest
@testable import AFCGoCore

final class VarioParserTests: XCTestCase {
    /// Satz mit richtiger Prüfsumme und Zeilenende
    private func nmea(_ body: String) -> Data {
        let c = body.utf8.reduce(UInt8(0), ^)
        return Data("$\(body)*\(String(format: "%02X", c))\r\n".utf8)
    }
    private func gps(_ e: [VarioEvent]) -> VarioGPS? {
        for case .gps(let g) in e { return g }
        return nil
    }
    private func baro(_ e: [VarioEvent]) -> (Double?, Double?)? {
        for case .baro(let p, let v) in e { return (p, v) }
        return nil
    }

    /// Beispielsatz aus der Dokumentation (LK8000, devXCTracer.cpp), Jahr angepasst. Seine gedruckte Prüfsumme (67) stimmt nicht, darum rechnet der Test sie selbst.
    func testXCTracer() {
        var p = VarioParser()
        let e = p.feed(nmea("XCTRC,2026,1,5,16,34,33,36,46.947508,7.453117,540.32,12.35,270.4,2.78,,,,964.93,98"))
        let g = gps(e)
        XCTAssertEqual(g?.t ?? 0, utcMs(2026, 1, 5, 16, 34, 33) + 360, accuracy: 1)
        XCTAssertEqual(g?.lat, 46.947508)
        XCTAssertEqual(g?.lon, 7.453117)
        XCTAssertEqual(g?.alt, 540.32)
        XCTAssertEqual(g?.gs, 12.35)
        XCTAssertEqual(g?.trk, 270.4)
        XCTAssertEqual(baro(e)?.0 ?? 0, PressureAltitude.meters(hPa: 964.93), accuracy: 0.01)
        XCTAssertEqual(baro(e)?.1, 2.78)
        XCTAssertTrue(e.contains(.battery(0.98)))
    }

    /// Bekannte NMEA-Beispielsätze mit ihrer Original-Prüfsumme
    func testDocumentedChecksum() {
        XCTAssertNotNil(VarioParser.fields("$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47"))
        XCTAssertNotNil(VarioParser.fields("$GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W*6A"))
        XCTAssertNil(VarioParser.fields("$GPRMC,123519,A,4807.039,N,01131.000,E,022.4,084.4,230394,003.1,W*6A"))
    }

    /// Ohne GPS-Empfang (0/0) gibt es Höhe und Steigen, aber keinen Punkt im Golf von Guinea.
    func testXCTracerWithoutGPS() {
        var p = VarioParser()
        let e = p.feed(nmea("XCTRC,2026,1,5,16,34,33,36,0,0,0,0,0,-1.2,,,,900.00,50"))
        XCTAssertNil(gps(e))
        XCTAssertEqual(baro(e)?.1, -1.2)
    }

    func testLK8EX1() {
        var p = VarioParser()
        let e = p.feed(nmea("LK8EX1,89875,99999,-123,22,1085,"))
        XCTAssertEqual(baro(e)?.0 ?? 0, PressureAltitude.meters(hPa: 898.75), accuracy: 0.01)
        XCTAssertEqual(baro(e)?.1 ?? 0, -1.23, accuracy: 1e-9)
        XCTAssertTrue(e.contains(.battery(0.85)))
        let a = p.feed(nmea("LK8EX1,999999,1500,9999,99,999"))
        XCTAssertEqual(a, [.baro(pAlt: 1500, vz: nil)])
        XCTAssertEqual(p.feed(nmea("LK8EX1,999999,99999,9999,99,999")), [])
        XCTAssertEqual(p.feed(nmea("LK8EX1,999999,99999,9999,99,3.7")), [], "Spannung ist kein Prozentwert")
    }

    func testLXWP0() {
        var p = VarioParser()
        XCTAssertEqual(p.feed(nmea("LXWP0,Y,222.3,1665.5,1.71,,,,,,239,174,10.1")), [.baro(pAlt: 1665.5, vz: 1.71)])
        XCTAssertEqual(p.feed(nmea("LXWP0,N,,1665.5,1,1,1,1,1,2.5,,,")), [.baro(pAlt: 1665.5, vz: 2.5)])
        XCTAssertEqual(p.feed(nmea("LXWP0,N,,,,,,,,,239,174,10.1")), [], "Kurs und Wind sind kein Steigen")
    }

    func testRMCWithGGA() {
        var p = VarioParser()
        XCTAssertEqual(p.feed(nmea("GPGGA,123519.00,4648.038,N,00731.000,E,1,08,0.9,545.4,M,46.9,M,,")), [])
        let g = gps(p.feed(nmea("GNRMC,123519.00,A,4648.038,N,00731.000,E,022.4,084.4,230626,003.1,W")))
        XCTAssertEqual(g?.t ?? 0, utcMs(2026, 6, 23, 12, 35, 19), accuracy: 1)
        XCTAssertEqual(g?.lat ?? 0, 46.8006333, accuracy: 1e-6)
        XCTAssertEqual(g?.lon ?? 0, 7.5166667, accuracy: 1e-6)
        XCTAssertEqual(g?.alt, 545.4)
        XCTAssertEqual(g?.gs ?? 0, 11.5235, accuracy: 0.001)
        XCTAssertEqual(g?.acc ?? 0, 4.5, accuracy: 1e-9)
        // alte Höhe zählt nicht, ungültiger Fix zählt nicht
        XCTAssertNil(gps(p.feed(nmea("GNRMC,123530.00,A,4648.038,N,00731.000,E,0,0,230626,,")))?.alt)
        XCTAssertNil(gps(p.feed(nmea("GNRMC,123531.00,V,4648.038,N,00731.000,E,0,0,230626,,"))))
        // Süd und West
        let sw = gps(p.feed(nmea("GPRMC,123532,A,3330.000,S,07030.000,W,0,0,010126,,")))
        XCTAssertEqual(sw?.lat, -33.5)
        XCTAssertEqual(sw?.lon, -70.5)
        XCTAssertEqual(sw?.t ?? 0, utcMs(2026, 1, 1, 12, 35, 32), accuracy: 1)
    }

    /// Bluetooth liefert 20-Byte-Stücke, manchmal beginnt der Empfang mitten in einem Satz.
    func testChunksAndGarbage() {
        var p = VarioParser()
        var bytes = Data([0x00, 0xFF, 0x31, 0x2C]) + Data("LK8EX1,1,2*00\r\n".utf8)
        bytes += nmea("LK8EX1,95000,99999,100,20,1050")
        bytes += Data("$LK8EX1,950".utf8)                       // abgebrochen, der nächste Satz beginnt sofort
        bytes += nmea("LK8EX1,95000,99999,200,20,1050")
        var vz: [Double] = []
        var i = bytes.startIndex
        while i < bytes.endIndex {
            let j = min(i + 20, bytes.endIndex)
            for case .baro(_, let v?) in p.feed(bytes[i..<j]) { vz.append(v) }
            i = j
        }
        XCTAssertEqual(vz, [1, 2])
    }

    func testWrongOrMissingChecksum() {
        var p = VarioParser()
        XCTAssertEqual(p.feed(Data("$LK8EX1,95000,99999,100,20,1050*00\r\n".utf8)), [])
        XCTAssertEqual(p.feed(Data("$LK8EX1,95000,99999,100,20,1050\r\n".utf8)), [])
        XCTAssertEqual(p.feed(Data(("$" + String(repeating: "x", count: 5_000) + "\r\n").utf8)), [])
        XCTAssertEqual(p.feed(nmea("LK8EX1,95000,99999,100,20,999")).count, 1, "danach geht es normal weiter")
    }

    func testImplausibleValues() {
        var p = VarioParser()
        XCTAssertEqual(p.feed(nmea("LK8EX1,500,99999,9000,20,999")), [])
        XCTAssertNil(gps(p.feed(nmea("XCTRC,2006,1,5,16,34,33,36,46.9,7.4,540,1,2,0,,,,964,98"))), "falsches Jahr nach Kaltstart")
        XCTAssertNil(gps(p.feed(nmea("XCTRC,2026,13,5,16,34,33,36,46.9,7.4,540,1,2,0,,,,964,98"))))
    }

    func testSourceGate() {
        var g = SourceGate(timeout: 4)
        XCTAssertFalse(g.active(t: 0))
        XCTAssertTrue(g.seen(t: 10))
        XCTAssertFalse(g.seen(t: 11))
        XCTAssertTrue(g.active(t: 14.9))
        XCTAssertFalse(g.active(t: 15))
        XCTAssertTrue(g.seen(t: 20), "nach der Pause übernimmt es neu")
        g.reset()
        XCTAssertFalse(g.active(t: 20))
    }
}
