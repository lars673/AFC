import UIKit
import Capacitor

/// Die Web-Ansicht von Capacitor mit dem eigenen Plugin AFCGo (Aufzeichnung für AFC Go).
class AFCBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AFCGoPlugin())
    }
}
