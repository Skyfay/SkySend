import BackgroundTasks
import UIKit

/// The one transfer that runs. Everything here happens on the main queue.
///
/// From iOS 26 on a continued processing task keeps the app running for as long as the transfer
/// moves, with its progress shown by the system. Before that, and when the system refuses the
/// task, the app gets the short grace period every app may ask for.
final class RunningTransfer {
  static let shared = RunningTransfer()

  /// Also listed in the Info.plist, see `app.config.ts`.
  private static let identifier = "\(Bundle.main.bundleIdentifier ?? "").transfer"
  /// Fine enough that a single chunk of a large file still moves it. A task that shows no
  /// progress is the first the system ends.
  private static let units: Int64 = 1_000_000

  var onEnd: (() -> Void)?

  private var running = false
  private var title = ""
  private var text = ""
  private var part = 0.0
  /// A `BGContinuedProcessingTask`, which iOS before 26 does not know.
  private var task: BGTask?
  private var grace = UIBackgroundTaskIdentifier.invalid

  /// Has to run before the app has finished launching, and only once.
  func register() {
    guard #available(iOS 26.0, *) else { return }
    _ = BGTaskScheduler.shared.register(
      forTaskWithIdentifier: Self.identifier,
      using: DispatchQueue.main
    ) { task in
      guard let task = task as? BGContinuedProcessingTask else {
        task.setTaskCompleted(success: false)
        return
      }
      RunningTransfer.shared.attach(task)
    }
  }

  func start(title: String, text: String) {
    self.title = title
    self.text = text
    part = 0
    // A new transfer in place of another one goes on in the task of the first.
    let isNew = !running
    running = true
    beginGrace()
    if isNew, #available(iOS 26.0, *) {
      let request = BGContinuedProcessingTaskRequest(
        identifier: Self.identifier,
        title: title,
        subtitle: text
      )
      // Refused, for example, when the person switched it off. The transfer goes on regardless.
      try? BGTaskScheduler.shared.submit(request)
    }
    show()
  }

  func update(part: Double, text: String) {
    guard running else { return }
    self.part = min(max(part, 0), 1)
    self.text = text
    show()
  }

  func stop(success: Bool) {
    guard running else { return }
    running = false
    if success {
      part = 1
      show()
    }
    if let task {
      task.setTaskCompleted(success: success)
      self.task = nil
    } else {
      BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.identifier)
    }
    endGrace()
  }

  @available(iOS 26.0, *)
  private func attach(_ task: BGContinuedProcessingTask) {
    // The transfer was over before the system came to it.
    guard running, self.task == nil else {
      task.setTaskCompleted(success: true)
      return
    }
    self.task = task
    task.progress.totalUnitCount = Self.units
    task.expirationHandler = { [weak self, weak task] in
      DispatchQueue.main.async {
        guard let self, let task, self.task === task else { return }
        self.expire()
      }
    }
    show()
  }

  /// The person pressed stop in the display of the system, or the system needs the resources. It
  /// does not say which. While the app is on the screen the transfer needs no task and goes on.
  private func expire() {
    // Time to tell the server that nothing more comes.
    beginGrace()
    task?.setTaskCompleted(success: false)
    task = nil
    if UIApplication.shared.applicationState == .background {
      onEnd?()
    }
  }

  private func show() {
    guard #available(iOS 26.0, *), let task = task as? BGContinuedProcessingTask else { return }
    task.progress.completedUnitCount = Int64(part * Double(Self.units))
    if task.title != title || task.subtitle != text {
      task.updateTitle(title, subtitle: text)
    }
  }

  private func beginGrace() {
    endGrace()
    grace = UIApplication.shared.beginBackgroundTask(withName: "transfer") { [weak self] in
      self?.endGrace()
    }
  }

  private func endGrace() {
    guard grace != .invalid else { return }
    UIApplication.shared.endBackgroundTask(grace)
    grace = .invalid
  }
}
