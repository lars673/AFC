import XCTest
@testable import AFCGoCore

final class FlightStoreTests: XCTestCase {
    private var dir: URL!
    private let base = 1_783_848_600_000.0   // 12.7.2026 09:30:00 UTC

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("afcgo-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func fix(_ s: Int) -> GoFix {
        GoFix(t: base + Double(s) * 1000, lat: 46.7, lon: 7.7, alt: 1900, gpsAlt: 1900, pAlt: 1880, vz: -1, gs: 9, trk: 180, acc: 5)
    }

    private func bLines(_ text: String) -> [String] {
        text.components(separatedBy: "\r\n").filter { $0.hasPrefix("B") }
    }

    func testFlightLifecycle() throws {
        let st = try FlightStore(dir: dir)
        let f = try st.begin(fixes: (0..<60).map(fix), takeoffAt: base + 60_000, pilot: "Lars", glider: "Iota", account: "u1", app: "1.0", device: "iPhone")
        XCTAssertTrue(f.name.hasPrefix("AFC-2026-07-12-093000-"), f.name)
        XCTAssertTrue(f.name.hasSuffix(".igc"))
        XCTAssertEqual(st.current?.id, f.id)
        try st.append([fix(60), fix(61)])
        XCTAssertEqual(st.list().count, 1)
        XCTAssertEqual(st.list().first?.closed, false)
        let done = try st.finish(landedAt: base + 61_000)
        XCTAssertTrue(done.closed)
        XCTAssertNil(st.current)
        let text = try st.igc(id: done.id)
        XCTAssertEqual(bLines(text).count, 62)
        XCTAssertTrue(text.contains("HFPLTPILOTINCHARGE:Lars"))
        try st.markUploaded(id: done.id, flightId: "abc")

        let again = try FlightStore(dir: dir)
        XCTAssertEqual(again.list().first?.uploaded, true)
        XCTAssertEqual(again.list().first?.flightId, "abc")
        XCTAssertEqual(again.list().first?.account, "u1")
        XCTAssertEqual(again.list().first?.takeoffAt, base + 60_000)
        try again.remove(id: done.id)
        XCTAssertTrue(again.list().isEmpty)
        XCTAssertThrowsError(try again.igc(id: done.id))
    }

    func testRecoversInterruptedFlightAndDropsTornLine() throws {
        do {
            let st = try FlightStore(dir: dir)
            _ = try st.begin(fixes: (0..<60).map(fix), takeoffAt: base + 60_000, pilot: "", glider: "", account: nil, app: "1.0", device: "iPhone")
            try st.append((60..<300).map(fix))
        }
        let files = try FileManager.default.contentsOfDirectory(at: dir.appendingPathComponent("flights"), includingPropertiesForKeys: nil)
        let igcURL = try XCTUnwrap(files.first { $0.pathExtension == "igc" })
        let h = try FileHandle(forWritingTo: igcURL)
        _ = try h.seekToEnd()
        try h.write(contentsOf: Data("B09350".utf8))
        try h.close()

        let st2 = try FlightStore(dir: dir)
        let rec = try st2.recover()
        XCTAssertEqual(rec.count, 1)
        let f = try XCTUnwrap(st2.list().first)
        XCTAssertTrue(f.closed)
        XCTAssertEqual(f.takeoffAt, base + 60_000)
        XCTAssertEqual(f.landedAt, base + 299_000, "Landung = letzter ganzer Fix")
        let text = try st2.igc(id: f.id)
        XCTAssertTrue(text.hasSuffix("\r\n"))
        XCTAssertEqual(bLines(text).count, 300)
        XCTAssertTrue(bLines(text).allSatisfy { $0.count == 35 }, "halbe Zeile weg")
        XCTAssertTrue(try st2.recover().isEmpty, "zweites Mal nichts mehr")
    }

    func testPruneKeepsNewestUploadedAndAllPending() throws {
        let st = try FlightStore(dir: dir)
        for k in 0..<5 {
            _ = try st.begin(fixes: [fix(k * 1000)], takeoffAt: base + Double(k) * 1_000_000, pilot: "", glider: "", account: nil, app: "1", device: "x")
            let f = try st.finish(landedAt: base + Double(k) * 1_000_000 + 60_000)
            if k < 4 { try st.markUploaded(id: f.id, flightId: "x\(k)") }
        }
        st.prune(keepUploaded: 2)
        let left = st.list()
        XCTAssertEqual(left.count, 3)
        XCTAssertEqual(left.filter { !$0.uploaded }.count, 1)
        XCTAssertEqual(Set(left.compactMap { $0.flightId }), ["x2", "x3"])
    }

    func testBeginWhileRecordingIsRefused() throws {
        let st = try FlightStore(dir: dir)
        _ = try st.begin(fixes: [fix(0)], takeoffAt: base, pilot: "", glider: "", account: nil, app: "1", device: "x")
        XCTAssertThrowsError(try st.begin(fixes: [fix(5)], takeoffAt: base + 5000, pilot: "", glider: "", account: nil, app: "1", device: "x"))
    }
}
