import Foundation

/// Ein aufgezeichneter Flug auf dem iPhone. Zeiten in ms seit 1970 (UTC).
public struct StoredFlight: Codable, Equatable {
    public var id: String
    /// Dateiname der IGC-Datei (auch fürs Flugbuch: gleicher Name = gleicher Flug)
    public var name: String
    public var takeoffAt: Double?
    public var landedAt: Double?
    public var closed: Bool
    public var uploaded: Bool
    /// Nummer im Flugbuch nach dem Hochladen ("" = Datei nicht lesbar)
    public var flightId: String?
    /// Konto, das aufgezeichnet hat (Flüge eines anderen Kontos bleiben auf dem iPhone)
    public var account: String?
    public var created: Double
}

public enum FlightStoreError: Error { case busy, notFound, noFlight }

/// Flüge als IGC-Datei plus kurze Beschreibung (JSON) im Ordner `flights`. Die laufende IGC-Datei wird Fix für Fix
/// geschrieben, damit bei einem Absturz der App nichts verloren geht; `recover()` schliesst solche Flüge beim nächsten Start.
public final class FlightStore {
    private let dir: URL
    private var metas: [String: StoredFlight] = [:]
    private var handle: FileHandle? = nil
    private var unsynced = 0
    public private(set) var current: StoredFlight? = nil

    public init(dir: URL) throws {
        self.dir = dir.appendingPathComponent("flights", isDirectory: true)
        try FileManager.default.createDirectory(at: self.dir, withIntermediateDirectories: true)
        let urls = try FileManager.default.contentsOfDirectory(at: self.dir, includingPropertiesForKeys: nil)
        for url in urls where url.pathExtension == "json" {
            if let data = try? Data(contentsOf: url), let m = try? JSONDecoder().decode(StoredFlight.self, from: data) {
                metas[m.id] = m
            }
        }
    }

    /// Neuen Flug anlegen: Kopf und die Fixe vor dem Start (60 s), danach `append` für jeden weiteren Fix.
    public func begin(fixes: [GoFix], takeoffAt: Double, pilot: String, glider: String, account: String?, app: String, device: String) throws -> StoredFlight {
        guard current == nil else { throw FlightStoreError.busy }
        let first = fixes.first?.t ?? takeoffAt
        let id = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(12))
        let name = "AFC-" + FlightStore.stamp(first) + "-" + String(id.prefix(4)) + ".igc"
        var text = IGC.header(firstFix: first, pilot: pilot, glider: glider, app: app, device: device)
        for f in fixes { text += IGC.bRecord(f) + "\r\n" }
        try Data(text.utf8).write(to: igcURL(id), options: .atomic)
        let acct = (account ?? "").isEmpty ? nil : account
        let m = StoredFlight(id: id, name: name, takeoffAt: takeoffAt, landedAt: nil, closed: false, uploaded: false,
                             flightId: nil, account: acct, created: Date().timeIntervalSince1970 * 1000)
        try save(m)
        let h = try FileHandle(forWritingTo: igcURL(id))
        _ = try h.seekToEnd()
        handle = h
        current = m
        unsynced = 0
        return m
    }

    /// Fixe an die laufende Datei hängen (sofort geschrieben, alle 30 Fixe auch auf den Speicher gezwungen).
    public func append(_ fixes: [GoFix]) throws {
        guard let h = handle, !fixes.isEmpty else { return }
        var text = ""
        for f in fixes { text += IGC.bRecord(f) + "\r\n" }
        try h.write(contentsOf: Data(text.utf8))
        unsynced += fixes.count
        if unsynced >= 30 {
            try h.synchronize()
            unsynced = 0
        }
    }

    /// Laufenden Flug schliessen.
    @discardableResult
    public func finish(landedAt: Double) throws -> StoredFlight {
        guard var m = current else { throw FlightStoreError.noFlight }
        try? handle?.synchronize()
        try? handle?.close()
        handle = nil
        m.landedAt = landedAt
        m.closed = true
        try save(m)
        current = nil
        return m
    }

    /// Alle Flüge, neuester zuerst.
    public func list() -> [StoredFlight] {
        metas.values.sorted { ($0.takeoffAt ?? $0.created) > ($1.takeoffAt ?? $1.created) }
    }

    public func igc(id: String) throws -> String {
        guard metas[id] != nil, let data = try? Data(contentsOf: igcURL(id)) else { throw FlightStoreError.notFound }
        return String(decoding: data, as: UTF8.self)
    }

    public func markUploaded(id: String, flightId: String) throws {
        guard var m = metas[id] else { throw FlightStoreError.notFound }
        m.uploaded = true
        m.flightId = flightId
        try save(m)
    }

    public func remove(id: String) throws {
        guard metas[id] != nil else { throw FlightStoreError.notFound }
        if current?.id == id {
            try? handle?.close()
            handle = nil
            current = nil
        }
        try? FileManager.default.removeItem(at: igcURL(id))
        try? FileManager.default.removeItem(at: metaURL(id))
        metas[id] = nil
    }

    /// Flüge, die beim Beenden der App noch offen waren, schliessen: halbe letzte Zeile weg, Landung = letzter ganzer Fix.
    @discardableResult
    public func recover() throws -> [StoredFlight] {
        var out: [StoredFlight] = []
        for var m in metas.values where !m.closed && m.id != current?.id {
            let url = igcURL(m.id)
            guard let data = try? Data(contentsOf: url) else {
                metas[m.id] = nil
                try? FileManager.default.removeItem(at: metaURL(m.id))
                continue
            }
            var text = String(decoding: data, as: UTF8.self)
            if !text.hasSuffix("\r\n"), let r = text.range(of: "\r\n", options: .backwards) {
                text = String(text[..<r.upperBound])
                try Data(text.utf8).write(to: url, options: .atomic)
            }
            m.landedAt = IGC.lastFixTime(text) ?? m.takeoffAt
            m.closed = true
            try save(m)
            out.append(m)
        }
        return out
    }

    /// Hochgeladene Flüge ausser den neuesten `keepUploaded` löschen (sie liegen im Flugbuch, mit der IGC-Datei).
    public func prune(keepUploaded: Int = 100) {
        let up = list().filter { $0.uploaded && $0.closed }
        for m in up.dropFirst(keepUploaded) { try? remove(id: m.id) }
    }

    // MARK: Dateien

    private func igcURL(_ id: String) -> URL { dir.appendingPathComponent(id + ".igc") }
    private func metaURL(_ id: String) -> URL { dir.appendingPathComponent(id + ".json") }

    private func save(_ m: StoredFlight) throws {
        metas[m.id] = m
        try JSONEncoder().encode(m).write(to: metaURL(m.id), options: .atomic)
    }

    static func stamp(_ ms: Double) -> String {
        let c = IGC.utc.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(timeIntervalSince1970: ms / 1000))
        return IGC.pad(c.year ?? 0, 4) + "-" + IGC.pad(c.month ?? 0, 2) + "-" + IGC.pad(c.day ?? 0, 2) + "-"
            + IGC.pad(c.hour ?? 0, 2) + IGC.pad(c.minute ?? 0, 2) + IGC.pad(c.second ?? 0, 2)
    }
}
