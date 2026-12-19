import Foundation

/// Gleiches Rauschen bei jedem Lauf (64-Bit-LCG), Werte von -0.5 bis +0.5.
struct Noise {
    private var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> Double {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return Double(state >> 11) / Double(UInt64(1) << 53) - 0.5
    }
}

/// Zeit in ms seit 1970 (UTC).
func utcMs(_ y: Int, _ mo: Int, _ d: Int, _ h: Int, _ mi: Int, _ s: Int) -> Double {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "UTC")!
    let c = DateComponents(year: y, month: mo, day: d, hour: h, minute: mi, second: s)
    return cal.date(from: c)!.timeIntervalSince1970 * 1000
}
