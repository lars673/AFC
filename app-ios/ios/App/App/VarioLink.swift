import Foundation
import CoreBluetooth
import AFCGoCore

/// Variometer über Bluetooth LE: suchen, verbinden, merken und nach einem Abbruch von selbst wieder verbinden.
/// Es gibt keinen gemeinsamen Dienst für Variometer. Darum abonniert AFC alles, was das gewählte Gerät von sich aus
/// sendet, und erkennt die Sätze am Inhalt (VarioParser). AFC schreibt nie etwas auf das Gerät. Alles auf dem Hauptthread.
final class VarioLink: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let shared = VarioLink()

    enum State: String { case idle, off, denied, unsupported, scanning, connecting, connected }

    struct Found { let id: String; let name: String; let rssi: Int }

    var onGPS: ((VarioGPS) -> Void)?
    var onBaro: ((Double?, Double?) -> Void)?
    /// Zustand oder Werte haben sich geändert (Werte höchstens einmal pro Sekunde)
    var onChange: (() -> Void)?

    private(set) var found: [Found] = []
    private(set) var battery: Double? = nil
    private(set) var pAlt: Double? = nil
    private(set) var vz: Double? = nil

    private var central: CBCentralManager?
    private var peripherals: [UUID: CBPeripheral] = [:]
    private var device: CBPeripheral?
    private var parsers: [CBUUID: VarioParser] = [:]
    private var scanning = false
    private var wantScan = false
    private var scanEnd: DispatchWorkItem?
    private var connectedAt: TimeInterval? = nil
    private var lastData: TimeInterval? = nil
    private var lastGPS: TimeInterval? = nil
    private var lastSent: TimeInterval = 0
    private let defaults = UserDefaults.standard

    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    var savedId: UUID? { defaults.string(forKey: "varioId").flatMap { UUID(uuidString: $0) } }
    var savedName: String? { defaults.string(forKey: "varioName") }

    var state: State {
        guard let c = central else { return .idle }
        switch c.state {
        case .poweredOff: return .off
        case .unauthorized: return .denied
        case .unsupported: return .unsupported
        default: break
        }
        if scanning || wantScan { return .scanning }
        guard savedId != nil else { return .idle }
        return device?.state == .connected ? .connected : .connecting
    }
    /// Kommen gerade lesbare Daten?
    var reading: Bool { state == .connected && lastData.map { now - $0 < 5 } ?? false }
    var hasGPS: Bool { state == .connected && lastGPS.map { now - $0 < 5 } ?? false }
    /// Verbunden, aber seit 10 Sekunden kein Satz, den AFC versteht
    var unreadable: Bool { state == .connected && !reading && connectedAt.map { now - $0 > 10 } ?? false }

    // MARK: Bedienung

    /// Beim Öffnen von AFC Go: ein gemerktes Variometer wieder verbinden. Ohne gemerktes Gerät fragt iOS nicht nach Bluetooth.
    func resume() {
        guard savedId != nil else { return }
        if central == nil { open() } else { connectSaved() }
    }

    func scan() {
        found = []
        wantScan = true
        if central == nil { open() } else { startScan() }
        onChange?()
    }

    func stopScan() {
        scanEnd?.cancel()
        scanEnd = nil
        wantScan = false
        if scanning { central?.stopScan() }
        scanning = false
        connectSaved()
        onChange?()
    }

    @discardableResult
    func connect(id: String) -> Bool {
        guard let u = UUID(uuidString: id), let p = peripherals[u] else { return false }
        if let d = device, d.identifier != u { central?.cancelPeripheralConnection(d) }
        defaults.set(u.uuidString, forKey: "varioId")
        defaults.set(found.first { $0.id == id }?.name ?? p.name ?? "Variometer", forKey: "varioName")
        clear()
        device = p
        stopScan()
        return true
    }

    func forget() {
        defaults.removeObject(forKey: "varioId")
        defaults.removeObject(forKey: "varioName")
        if let d = device { central?.cancelPeripheralConnection(d) }
        device = nil
        clear()
        onChange?()
    }

    private func open() { central = CBCentralManager(delegate: self, queue: .main) }

    private func clear() {
        parsers = [:]
        connectedAt = nil
        lastData = nil
        lastGPS = nil
        battery = nil
        pAlt = nil
        vz = nil
    }

    private func startScan() {
        guard let c = central, c.state == .poweredOn, wantScan, !scanning else { return }
        scanning = true
        c.scanForPeripherals(withServices: nil, options: nil)
        let end = DispatchWorkItem { [weak self] in self?.stopScan() }
        scanEnd = end
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: end)
    }

    /// iOS verbindet, sobald das Gerät in Reichweite ist, auch wenn das erst viel später ist.
    private func connectSaved() {
        guard let c = central, c.state == .poweredOn, let id = savedId else { return }
        if device?.identifier != id { device = peripherals[id] ?? c.retrievePeripherals(withIdentifiers: [id]).first }
        guard let d = device else { return }
        peripherals[id] = d
        d.delegate = self
        if d.state == .disconnected || d.state == .disconnecting { c.connect(d, options: nil) }
    }

    // MARK: CBCentralManagerDelegate

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn {
            if wantScan { startScan() } else { connectSaved() }
        } else {
            scanning = false
            clear()
        }
        onChange?()
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? peripheral.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, advertisementData[CBAdvertisementDataIsConnectable] as? Bool ?? true else { return }
        peripherals[peripheral.identifier] = peripheral
        let id = peripheral.identifier.uuidString
        guard !found.contains(where: { $0.id == id }) else { return }
        found.append(Found(id: id, name: name, rssi: rssi.intValue))
        onChange?()
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard peripheral.identifier == savedId else { central.cancelPeripheralConnection(peripheral); return }
        clear()
        connectedAt = now
        peripheral.delegate = self
        peripheral.discoverServices(nil)
        onChange?()
        DispatchQueue.main.asyncAfter(deadline: .now() + 11) { [weak self] in self?.onChange?() }   // dann ist klar, ob es lesbar ist
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) { lost(peripheral) }
    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) { lost(peripheral) }

    private func lost(_ p: CBPeripheral) {
        guard p.identifier == savedId else { return }
        clear()
        onChange?()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.connectSaved() }
    }

    // MARK: CBPeripheralDelegate

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        for s in peripheral.services ?? [] { peripheral.discoverCharacteristics(nil, for: s) }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        for c in service.characteristics ?? [] where !c.properties.isDisjoint(with: [.notify, .indicate]) {
            peripheral.setNotifyValue(true, for: c)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didModifyServices invalidatedServices: [CBService]) { peripheral.discoverServices(nil) }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral.identifier == savedId, let d = characteristic.value else { return }
        let events = parsers[characteristic.uuid, default: VarioParser()].feed(d)
        guard !events.isEmpty else { return }
        let first = !reading
        lastData = now
        for e in events {
            switch e {
            case .gps(let g):
                lastGPS = now
                onGPS?(g)
            case .baro(let p, let v):
                if let p = p { pAlt = p }
                if let v = v { vz = v }
                onBaro?(p, v)
            case .battery(let b):
                battery = b
            }
        }
        if first || now - lastSent >= 1 {
            lastSent = now
            onChange?()
        }
    }
}
