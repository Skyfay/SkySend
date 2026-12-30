import ExpoModulesCore
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// A chosen file that still lies where it was, in the library or behind the Files app.
private final class HeldItem {
  enum Source {
    case photo(NSItemProvider)
    /// `scope` is what the person allowed the app to read: the file itself, or its folder.
    case file(URL, scope: URL)
  }

  let source: Source
  /// Stops the copy that runs.
  var cancel: (() -> Void)?

  init(_ source: Source) {
    self.source = source
  }
}

public final class PickFilesModule: Module {
  private struct Request {
    let kind: String
    let limit: Int
    let promise: Promise
    /// Nobody else holds it, the pickers only know it weakly.
    let delegate: PickerDelegate
  }

  /// The picker that is open. Only touched on the main queue.
  private var request: Request?

  /// The chosen files until they are released.
  private var items: [String: HeldItem] = [:]
  private let lock = NSLock()

  /// A copy waits here for as long as iCloud takes.
  private let copies = DispatchQueue(
    label: "app.skysend.pick-files", qos: .userInitiated, attributes: .concurrent)

  public func definition() -> ModuleDefinition {
    Name("PickFiles")

    AsyncFunction("pick") { (kind: String, limit: Int, promise: Promise) in
      guard self.request == nil else {
        throw PickFilesException("Another picker is open")
      }
      guard let current = self.appContext?.utilities?.currentViewController() else {
        throw PickFilesException("There is no screen to show the picker on")
      }
      let delegate = PickerDelegate(self)
      let picker = Self.picker(kind, limit: limit, delegate: delegate)
      picker.presentationController?.delegate = delegate
      self.request = Request(kind: kind, limit: limit, promise: promise, delegate: delegate)
      current.present(picker, animated: true)
    }.runOnQueue(.main)

    AsyncFunction("take") { (id: String, promise: Promise) in
      self.take(id, promise)
    }

    AsyncFunction("release") { (ids: [String]) in
      let released = self.locked { ids.compactMap { self.items.removeValue(forKey: $0) } }
      released.forEach { $0.cancel?() }
    }
  }

  private static func picker(
    _ kind: String, limit: Int, delegate: PickerDelegate
  ) -> UIViewController {
    if kind == "photos" {
      var configuration = PHPickerConfiguration()
      configuration.filter = .any(of: [.images, .videos])
      configuration.selectionLimit = limit
      // The original as it is, nothing is converted.
      configuration.preferredAssetRepresentationMode = .current
      let picker = PHPickerViewController(configuration: configuration)
      picker.delegate = delegate
      return picker
    }
    // Without a copy, which the system would only make one file after another.
    let picker = UIDocumentPickerViewController(
      forOpeningContentTypes: [kind == "folder" ? .folder : .item], asCopy: false)
    picker.allowsMultipleSelection = kind != "folder"
    picker.delegate = delegate
    picker.modalPresentationStyle = .pageSheet
    return picker
  }

  // MARK: - What was chosen

  fileprivate func finish(photos: [PHPickerResult]) {
    guard let request = endRequest() else { return }
    if photos.isEmpty {
      request.promise.resolve()
      return
    }
    request.promise.resolve(answer(photos.map { hold(.photo($0.itemProvider), path: "") }))
  }

  fileprivate func finish(files: [URL]) {
    guard let request = endRequest() else { return }
    guard let first = files.first else {
      request.promise.resolve()
      return
    }
    if request.kind != "folder" {
      request.promise.resolve(answer(files.map { hold(.file($0, scope: $0), path: "") }))
      return
    }
    // A large folder takes a while to read.
    copies.async {
      do {
        request.promise.resolve(try self.answer(folder: first, limit: request.limit))
      } catch {
        request.promise.reject(error)
      }
    }
  }

  private func endRequest() -> Request? {
    defer { request = nil }
    return request
  }

  private func answer(
    _ items: [[String: Any]], folder: String? = nil, more: Bool = false
  ) -> [String: Any] {
    var answer: [String: Any] = ["items": items, "more": more]
    if let folder {
      answer["folder"] = folder
    }
    return answer
  }

  private func hold(_ source: HeldItem.Source, path: String) -> [String: Any] {
    let id = UUID().uuidString
    locked { items[id] = HeldItem(source) }
    return ["id": id, "path": path]
  }

  private func answer(folder: URL, limit: Int) throws -> [String: Any] {
    let allowed = folder.startAccessingSecurityScopedResource()
    defer {
      if allowed {
        folder.stopAccessingSecurityScopedResource()
      }
    }
    var found: [(URL, String)] = []
    var folders = [(folder, "")]
    while !folders.isEmpty {
      let (current, path) = folders.removeFirst()
      let children = try Self.children(of: current)
      for child in children {
        var name = child.lastPathComponent
        var url = child
        if name.hasPrefix(".") {
          // A file that is only in iCloud can show as ".name.icloud". Anything else with a dot is
          // hidden, so nobody saw it when they chose the folder.
          guard name.hasSuffix(".icloud"), name.count > 8 else { continue }
          name = String(name.dropFirst().dropLast(7))
          url = current.appendingPathComponent(name)
        } else {
          let values = try child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
          if values.isSymbolicLink == true { continue }
          if values.isDirectory == true {
            folders.append((child, "\(path)\(name)/"))
            continue
          }
        }
        if limit > 0 && found.count == limit {
          return answer([], folder: folder.lastPathComponent, more: true)
        }
        found.append((url, path + name))
      }
    }
    return answer(
      found.map { url, path in hold(.file(url, scope: folder), path: path) },
      folder: folder.lastPathComponent)
  }

  /// Through the coordinator, so the app behind the folder can fill it first.
  private static func children(of folder: URL) throws -> [URL] {
    var result: Result<[URL], Error> = .success([])
    var failure: NSError?
    NSFileCoordinator().coordinate(readingItemAt: folder, options: [], error: &failure) { url in
      result = Result {
        try FileManager.default.contentsOfDirectory(
          at: url, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey]
        ).sorted { $0.lastPathComponent < $1.lastPathComponent }
      }
    }
    if let failure {
      throw failure
    }
    return try result.get()
  }

  // MARK: - Copies

  private func take(_ id: String, _ promise: Promise) {
    guard let item = locked({ items[id] }) else {
      promise.reject(PickFilesException("The file is no longer selected"))
      return
    }
    let settle = { (result: Result<[String: Any], Error>) in
      self.locked { item.cancel = nil }
      switch result {
      case .success(let file): promise.resolve(file)
      case .failure(let error): promise.reject(error)
      }
    }
    switch item.source {
    case .photo(let provider):
      takePhoto(provider, id, item, settle)
    case .file(let url, let scope):
      copies.async {
        settle(Result { try self.takeFile(url, scope: scope, id, item) })
      }
    }
  }

  private func takePhoto(
    _ provider: NSItemProvider, _ id: String, _ item: HeldItem,
    _ settle: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    let image = provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
    let type = image ? UTType.image : UTType.movie
    let progress = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) {
      url, error in
      // The file goes away as soon as this returns.
      settle(Result {
        guard let url else {
          throw error ?? PickFilesException("The photo cannot be read")
        }
        let target = try Self.target(id, like: url)
        try FileManager.default.copyItem(at: url, to: target)
        let name = provider.suggestedName.map { "\($0).\(url.pathExtension)" }
        return Self.taken(target, name: name ?? url.lastPathComponent, image: image)
      })
    }
    onCancel(of: item, id) { progress.cancel() }
  }

  private func takeFile(
    _ url: URL, scope: URL, _ id: String, _ item: HeldItem
  ) throws -> [String: Any] {
    let allowed = scope.startAccessingSecurityScopedResource()
    defer {
      if allowed {
        scope.stopAccessingSecurityScopedResource()
      }
    }
    let target = try Self.target(id, like: url)
    let coordinator = NSFileCoordinator()
    onCancel(of: item, id) { coordinator.cancel() }
    var result: Result<Void, Error> = .success(())
    var failure: NSError?
    // Waits until iCloud or another app has brought the file.
    coordinator.coordinate(readingItemAt: url, options: .withoutChanges, error: &failure) { url in
      result = Result {
        // A document that is a folder inside cannot be sent as a file.
        if try url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true {
          throw PickFilesException("This is a folder")
        }
        try FileManager.default.copyItem(at: url, to: target)
      }
    }
    if let failure {
      throw failure
    }
    try result.get()
    let image = UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false
    return Self.taken(target, name: url.lastPathComponent, image: image)
  }

  /// Runs `cancel` at once when the file was released in the meantime.
  private func onCancel(of item: HeldItem, _ id: String, _ cancel: @escaping () -> Void) {
    let released = locked { () -> Bool in
      item.cancel = cancel
      return items[id] == nil
    }
    if released {
      cancel()
    }
  }

  private static func target(_ id: String, like source: URL) throws -> URL {
    let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("picked", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let target = folder.appendingPathComponent(id)
    return source.pathExtension.isEmpty
      ? target : target.appendingPathExtension(source.pathExtension)
  }

  private static func taken(_ file: URL, name: String, image: Bool) -> [String: Any] {
    return ["uri": file.absoluteString, "name": name, "image": image]
  }

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }
}

/// The pickers answer to this one, since a module is no `NSObject`.
private final class PickerDelegate: NSObject, PHPickerViewControllerDelegate,
  UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  private weak var module: PickFilesModule?

  init(_ module: PickFilesModule) {
    self.module = module
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    // An alert or another picker may follow, which needs the screen for itself.
    picker.dismiss(animated: true) { [module] in
      module?.finish(photos: results)
    }
  }

  func documentPicker(
    _ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]
  ) {
    module?.finish(files: urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    module?.finish(files: [])
  }

  /// Pulled down.
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    module?.finish(files: [])
  }
}

private final class PickFilesException: GenericException<String>, @unchecked Sendable {
  override var reason: String {
    param
  }
}
