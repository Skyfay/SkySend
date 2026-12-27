import ExpoModulesCore
import UIKit

/// Puts the launch screen over the app while it is not in use, so neither the app switcher nor
/// the picture the system keeps of the app shows a note, a password or a link.
///
/// It comes when the app gets inactive and not only in the background, since the app switcher
/// shows an app that was just left before it reaches the background.
public final class HideContentAppDelegate: ExpoAppDelegateSubscriber {
  /// A window of its own, since sheets and alerts lie above the views of the app.
  private var covers: [UIWindow] = []

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Both are also sent to an app with scenes, where the methods of the delegate are not called.
    let center = NotificationCenter.default
    center.addObserver(
      self,
      selector: #selector(cover),
      name: UIApplication.willResignActiveNotification,
      object: nil
    )
    center.addObserver(
      self,
      selector: #selector(uncover),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )
    return true
  }

  @objc private func cover() {
    guard covers.isEmpty else { return }
    covers = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .map { scene in
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.rootViewController =
          UIStoryboard(name: "SplashScreen", bundle: .main).instantiateInitialViewController()
        // Shown without becoming the key window, so the keyboard stays where it was.
        window.isHidden = false
        return window
      }
  }

  @objc private func uncover() {
    covers.forEach { $0.isHidden = true }
    covers = []
  }
}
