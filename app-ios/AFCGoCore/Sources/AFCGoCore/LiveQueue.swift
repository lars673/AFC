import Foundation

/// Live-Link von AFC Go auf dem iPhone: welche Punkte wann an den Server gehen (POST /api/go/live/pos).
/// Reine Logik ohne Netz, damit sie getestet werden kann; senden tut GoRecorder.
///
/// - Ein Punkt alle 2 s (wie der Server speichert, lib/golive.js LIVE.stepMs), der neueste immer.
/// - Senden alle 15 s in der Luft, alle 60 s am Boden, sofort bei Start, Landung und Phasenwechsel.
/// - Ohne Empfang sammelt die Warteschlange weiter (höchstens 6000 Punkte = über 3 Stunden) und schickt sie nach,
///   sobald es wieder geht, in Paketen von höchstens 900 Punkten. Nach einem Fehler wartet sie länger (bis 2 min).
public final class LiveQueue {
    public static let stepMs = 2_000.0
    public static let maxQueue = 6_000
    public static let maxBatch = 900
    public static let flyEveryMs = 15_000.0
    public static let groundEveryMs = 60_000.0

    public private(set) var pending: [GoFix] = []
    private var lastSent: Double = -1e18
    private var failures = 0
    private var retryAt: Double = 0
    private var phaseDirty = false
    public private(set) var inFlight = false

    public init() {}

    /// Neuer Fix der Aufnahme. Höchstens alle 2 s einer, der letzte ist immer der neueste: er wird ersetzt, bis 2 s
    /// seit dem vorletzten vergangen sind (genau wie mergeFixes() in lib/golive.js).
    public func add(_ f: GoFix) {
        guard f.lat.isFinite, f.lon.isFinite, f.t.isFinite else { return }
        if let l = pending.last {
            if f.t <= l.t { return }
            if pending.count >= 2, f.t - l.t < LiveQueue.stepMs, l.t - pending[pending.count - 2].t < LiveQueue.stepMs {
                pending[pending.count - 1] = f
                return
            }
        }
        pending.append(f)
        if pending.count > LiveQueue.maxQueue { pending.removeFirst(pending.count - LiveQueue.maxQueue) }
    }

    /// Start, Landung oder Ende: beim nächsten Mal sofort senden.
    public func phaseChanged() { phaseDirty = true }

    /// Jetzt senden? now in ms (Uhrzeit), flying: in der Luft.
    public func due(now: Double, flying: Bool) -> Bool {
        guard !inFlight, now >= retryAt else { return false }
        if phaseDirty { return true }
        guard !pending.isEmpty else { return false }
        return now - lastSent >= (flying ? LiveQueue.flyEveryMs : LiveQueue.groundEveryMs)
    }

    /// Das nächste Paket (älteste zuerst) als [t, lat, lon, alt, vz, gs] wie lib/golive.js cleanFixes() es liest.
    public func batch() -> (fixes: [[Any]], upTo: Double?) {
        let part = pending.prefix(LiveQueue.maxBatch)
        inFlight = true
        let rows: [[Any]] = part.map { f in
            [f.t, (f.lat * 1e6).rounded() / 1e6, (f.lon * 1e6).rounded() / 1e6,
             LiveQueue.val(f.alt.map { $0.rounded() }), LiveQueue.val(f.vz.map { ($0 * 10).rounded() / 10 }),
             LiveQueue.val(f.gs.map { ($0 * 10).rounded() / 10 })]
        }
        return (rows, part.last?.t)
    }

    /// Paket angekommen: diese Punkte weg, Wartezeit zurück.
    public func sent(upTo: Double?, now: Double) {
        inFlight = false
        if let t = upTo, let i = pending.firstIndex(where: { $0.t > t }) { pending.removeFirst(i) }
        else if upTo != nil { pending.removeAll() }
        lastSent = now
        phaseDirty = false
        failures = 0
        retryAt = 0
    }

    /// Kein Empfang oder Serverfehler: behalten und später nochmals (15 s, 30 s, 60 s, dann alle 2 min).
    public func failed(now: Double) {
        inFlight = false
        failures += 1
        retryAt = now + min(120_000, 15_000 * pow(2, Double(failures - 1)))
    }

    /// Wie viele Punkte noch warten (für die Anzeige «Live: 3 min nicht gesendet»).
    public var waitingSince: Double? { pending.first?.t }

    public func reset() {
        pending = []
        lastSent = -1e18
        failures = 0
        retryAt = 0
        phaseDirty = false
        inFlight = false
    }

    static func val(_ v: Double?) -> Any {
        if let v = v, v.isFinite { return v }
        return NSNull()
    }
}
