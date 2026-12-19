import Foundation

public struct StoredFlight: Codable, Equatable {
    public var id: String
    public var name: String
    public var takeoffAt: Double?
    public var landedAt: Double?
    public var closed: Bool
    public var uploaded: Bool
    public var flightId: String?
    public var account: String?
    public var created: Double
}

public enum FlightStoreError: Error { case busy, notFound, noFlight }

/// Flüge auf dem iPhone. STUB
public final class FlightStore {
    public private(set) var current: StoredFlight? = nil
    public init(dir: URL) throws {}
    public func begin(fixes: [GoFix], takeoffAt: Double, pilot: String, glider: String, account: String?, app: String, device: String) throws -> StoredFlight { throw FlightStoreError.noFlight }
    public func append(_ fixes: [GoFix]) throws {}
    public func finish(landedAt: Double) throws -> StoredFlight { throw FlightStoreError.noFlight }
    public func list() -> [StoredFlight] { [] }
    public func igc(id: String) throws -> String { throw FlightStoreError.notFound }
    public func markUploaded(id: String, flightId: String) throws {}
    public func remove(id: String) throws {}
    public func recover() throws -> [StoredFlight] { [] }
    public func prune(keepUploaded: Int) {}
}
