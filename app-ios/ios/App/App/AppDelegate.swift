import UIKit
import Capacitor
import UserNotifications

class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self   // AFC Go: Antwort auf «Alles ok?» aus der Mitteilung
        GoRecorder.shared.prepare()   // AFC Go: unterbrochene Flüge abschliessen
        return true
    }

    /// «Mir geht es gut» oder «Hilfe holen» direkt in der Mitteilung, auch bei gesperrtem iPhone.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.actionIdentifier
        DispatchQueue.main.async {
            if id == "OK" { GoRecorder.shared.emergencyAnswer(ok: true) }
            else if id == "HELP" { GoRecorder.shared.emergencyAnswer(ok: false) }
            completionHandler()
        }
    }

    /// Offen zeigt die Flugkarte «Alles ok?» selbst; andere Mitteilungen trotzdem als Banner.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let ask = notification.request.content.categoryIdentifier == GoRecorder.askCategory
        completionHandler(ask ? [] : [.banner, .sound, .list])
    }

    func applicationWillTerminate(_ application: UIApplication) {
        GoRecorder.shared.terminate()
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}
