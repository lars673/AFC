import Foundation

/// Ein Fix der Aufzeichnung (1 Hz). t in ms seit 1970 (UTC), Höhen in m, vz/gs in m/s, trk in Grad.
public struct GoFix: Codable, Equatable {
    public var t: Double
    public var lat: Double
    public var lon: Double
    /// beste Höhe (Luftdruck, an GPS angeglichen)
    public var alt: Double?
    public var gpsAlt: Double?
    /// Druckhöhe nach Standardatmosphäre (ISA)
    public var pAlt: Double?
    public var vz: Double?
    public var gs: Double?
    public var trk: Double?
    /// horizontale Genauigkeit in m
    public var acc: Double?

    public init(t: Double, lat: Double, lon: Double, alt: Double? = nil, gpsAlt: Double? = nil, pAlt: Double? = nil,
                vz: Double? = nil, gs: Double? = nil, trk: Double? = nil, acc: Double? = nil) {
        self.t = t; self.lat = lat; self.lon = lon; self.alt = alt; self.gpsAlt = gpsAlt; self.pAlt = pAlt
        self.vz = vz; self.gs = gs; self.trk = trk; self.acc = acc
    }
}
