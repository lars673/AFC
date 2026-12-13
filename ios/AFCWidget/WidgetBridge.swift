// Kleines Capacitor-Plugin in der App (nicht im Widget): legt den persönlichen Widget-Link in die App Group
// und lädt das Widget neu. Aufruf aus app.js nach POST /api/me/widget:
//   Capacitor.Plugins.AFCWidget.setURL({ url })   bzw.   .clear()
import Foundation
import Capacitor
import WidgetKit

@objc(AFCWidgetPlugin)
public class AFCWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AFCWidgetPlugin"
    public let jsName = "AFCWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setURL", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    @objc func setURL(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), url.hasPrefix("https://") else { call.reject("url fehlt"); return }
        UserDefaults(suiteName: "group.ch.afc.app")?.set(url, forKey: "widgetURL")
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        let d = UserDefaults(suiteName: "group.ch.afc.app")
        d?.removeObject(forKey: "widgetURL")
        d?.removeObject(forKey: "widgetCache")
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
