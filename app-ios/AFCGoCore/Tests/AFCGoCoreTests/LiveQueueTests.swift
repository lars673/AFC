import XCTest
@testable import AFCGoCore

final class LiveQueueTests: XCTestCase {
    private func fix(_ s: Double) -> GoFix { GoFix(t: s * 1000, lat: 46.7 + s * 1e-5, lon: 7.8, alt: 1500.4, vz: 1.26, gs: 9.04) }

    func testThinsToTwoSecondsKeepsNewest() {
        let q = LiveQueue()
        for s in 0..<11 { q.add(fix(Double(s))) }
        // 0, 2, 4, 6, 8, 10 (der neueste ist immer dabei)
        XCTAssertEqual(q.pending.map { $0.t / 1000 }, [0, 2, 4, 6, 8, 10])
        q.add(fix(11))
        XCTAssertEqual(q.pending.last?.t, 11_000, "vorläufig der neueste")
        XCTAssertEqual(q.pending.count, 7)
        q.add(fix(12))
        XCTAssertEqual(q.pending.map { $0.t / 1000 }.suffix(2), [10, 12], "ersetzt den vorläufigen")
        q.add(fix(5))   // älter: ignoriert
        XCTAssertEqual(q.pending.count, 7)
    }

    func testRowsMatchServerFormat() {
        let q = LiveQueue()
        q.add(GoFix(t: 1000, lat: 46.1234567, lon: 7.7654321, alt: 1500.6, vz: -1.26, gs: nil))
        let b = q.batch()
        XCTAssertEqual(b.upTo, 1000)
        let r = b.fixes[0]
        XCTAssertEqual(r[0] as? Double, 1000)
        XCTAssertEqual(r[1] as? Double, 46.123457)
        XCTAssertEqual(r[2] as? Double, 7.765432)
        XCTAssertEqual(r[3] as? Double, 1501)
        XCTAssertEqual(r[4] as? Double, -1.3)
        XCTAssertTrue(r[5] is NSNull)
        XCTAssertNoThrow(try JSONSerialization.data(withJSONObject: ["fx": b.fixes]))
    }

    func testTimingFlyingGroundAndPhase() {
        let q = LiveQueue()
        XCTAssertFalse(q.due(now: 0, flying: true), "nichts zu senden")
        q.add(fix(0))
        XCTAssertTrue(q.due(now: 0, flying: true), "erstes Mal sofort")
        let b = q.batch()
        XCTAssertFalse(q.due(now: 1, flying: true), "läuft schon")
        q.sent(upTo: b.upTo, now: 1000)
        XCTAssertTrue(q.pending.isEmpty)
        q.add(fix(2))
        XCTAssertFalse(q.due(now: 10_000, flying: true))
        XCTAssertTrue(q.due(now: 16_000, flying: true), "15 s in der Luft")
        XCTAssertFalse(q.due(now: 16_000, flying: false), "60 s am Boden")
        XCTAssertTrue(q.due(now: 61_000, flying: false))
        q.phaseChanged()
        XCTAssertTrue(q.due(now: 2_000, flying: false), "Landung: sofort")
    }

    func testOfflineKeepsAndBacksOff() {
        let q = LiveQueue()
        for s in stride(from: 0, to: 600, by: 2) { q.add(fix(Double(s))) }
        XCTAssertEqual(q.pending.count, 300)
        _ = q.batch()
        q.failed(now: 100_000)
        XCTAssertEqual(q.pending.count, 300, "nichts verloren")
        XCTAssertFalse(q.due(now: 110_000, flying: true))
        XCTAssertTrue(q.due(now: 115_000, flying: true), "nach 15 s nochmals")
        _ = q.batch(); q.failed(now: 115_000)
        XCTAssertFalse(q.due(now: 140_000, flying: true))
        XCTAssertTrue(q.due(now: 145_000, flying: true), "dann nach 30 s")
        // neue Punkte während des Sendens bleiben
        let b = q.batch()
        q.add(fix(700))
        q.sent(upTo: b.upTo, now: 146_000)
        XCTAssertEqual(q.pending.map { $0.t }, [700_000])
    }

    func testBatchesAndCap() {
        let q = LiveQueue()
        for s in stride(from: 0, to: 2 * 7000, by: 2) { q.add(fix(Double(s))) }
        XCTAssertEqual(q.pending.count, LiveQueue.maxQueue, "höchstens 6000, älteste fallen weg")
        let b = q.batch()
        XCTAssertEqual(b.fixes.count, LiveQueue.maxBatch)
        q.sent(upTo: b.upTo, now: 0)
        XCTAssertEqual(q.pending.count, LiveQueue.maxQueue - LiveQueue.maxBatch)
    }
}
