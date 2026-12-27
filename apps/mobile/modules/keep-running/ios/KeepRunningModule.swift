import ExpoModulesCore
import UIKit

struct KeepRunningTexts: Record {
  @Field var title: String = ""
  @Field var text: String = ""
}

public final class KeepRunningModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KeepRunning")

    Events("onEnd")

    Constant("lasting") { () -> Bool in
      if #available(iOS 26.0, *) {
        return true
      }
      return false
    }

    OnCreate {
      DispatchQueue.main.async { [weak self] in
        RunningTransfer.shared.onEnd = { [weak self] in
          self?.sendEvent("onEnd", ["byPerson": false])
        }
      }
    }

    AsyncFunction("start") { (texts: KeepRunningTexts) in
      RunningTransfer.shared.start(title: texts.title, text: texts.text)
    }.runOnQueue(.main)

    AsyncFunction("update") { (part: Double, text: String) in
      RunningTransfer.shared.update(part: part, text: text)
    }.runOnQueue(.main)

    AsyncFunction("stop") { (success: Bool, _: String?) in
      RunningTransfer.shared.stop(success: success)
    }.runOnQueue(.main)
  }
}

public final class KeepRunningAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    RunningTransfer.shared.register()
    return true
  }
}
