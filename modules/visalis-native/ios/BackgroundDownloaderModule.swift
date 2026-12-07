import Foundation
import UIKit
import ExpoModulesCore

/// Handles iOS waking the app when a background URLSession download finishes while suspended.
public class VisalisBackgroundSessionSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    if identifier == BackgroundDownloadManager.sessionIdentifier {
      BackgroundDownloadManager.shared.backgroundCompletionHandler = completionHandler
      BackgroundDownloadManager.shared.ensureSession()
    }
  }
}

/// Real iOS background download engine built on URLSessionConfiguration.background.
/// Survives screen lock and app suspension, computes live transfer speed, and persists resumeData on pause/failure.
final class BackgroundDownloadManager: NSObject, URLSessionDownloadDelegate {
  static let shared = BackgroundDownloadManager()
  static let sessionIdentifier = "io.github.giulio177.visalis.downloads"

  var backgroundCompletionHandler: (() -> Void)?
  var onEvent: ((String, [String: Any]) -> Void)?

  private lazy var session: URLSession = {
    let config = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
    config.isDiscretionary = false
    config.sessionSendsLaunchEvents = true
    config.waitsForConnectivity = true
    config.allowsExpensiveNetworkAccess = true
    config.allowsConstrainedNetworkAccess = true
    return URLSession(configuration: config, delegate: self, delegateQueue: nil)
  }()

  private let lock = NSLock()
  private var activeTasks: [String: URLSessionDownloadTask] = [:]
  private var destinations: [String: URL] = [:]
  private var lastTick: [String: (time: CFAbsoluteTime, bytes: Int64)] = [:]

  private var cacheDir: URL {
    let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    let dir = base.appendingPathComponent("downloads", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private func resumeFile(for id: String) -> URL {
    cacheDir.appendingPathComponent("\(id).resume")
  }

  func ensureSession() {
    _ = session
  }

  func start(id: String, urlString: String, destinationPath: String, headers: [String: String], wifiOnly: Bool) throws {
    guard let url = URL(string: urlString) else {
      throw NSError(domain: "VisalisDownloader", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid download URL"])
    }
    let destination = URL(fileURLWithPath: destinationPath)
    try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)

    let task: URLSessionDownloadTask
    let resumeURL = resumeFile(for: id)
    if let resumeData = try? Data(contentsOf: resumeURL), !resumeData.isEmpty {
      task = session.downloadTask(withResumeData: resumeData)
      try? FileManager.default.removeItem(at: resumeURL)
    } else {
      var request = URLRequest(url: url)
      request.allowsCellularAccess = !wifiOnly
      for (key, value) in headers {
        request.setValue(value, forHTTPHeaderField: key)
      }
      task = session.downloadTask(with: request)
    }

    task.taskDescription = "\(id)|\(destinationPath)"
    lock.lock()
    activeTasks[id] = task
    destinations[id] = destination
    lastTick[id] = (CFAbsoluteTimeGetCurrent(), 0)
    lock.unlock()

    task.resume()
  }

  func pause(id: String) {
    lock.lock()
    let task = activeTasks[id]
    lock.unlock()
    guard let task else { return }

    task.cancel { [weak self] data in
      guard let self else { return }
      if let data, !data.isEmpty {
        try? data.write(to: self.resumeFile(for: id), options: .atomic)
      }
      self.lock.lock()
      self.activeTasks.removeValue(forKey: id)
      self.lastTick.removeValue(forKey: id)
      self.lock.unlock()
      self.onEvent?("onDownloadPaused", ["id": id, "hasResumeData": (data?.isEmpty == false)])
    }
  }

  func cancel(id: String) {
    lock.lock()
    let task = activeTasks.removeValue(forKey: id)
    destinations.removeValue(forKey: id)
    lastTick.removeValue(forKey: id)
    lock.unlock()
    task?.cancel()
    try? FileManager.default.removeItem(at: resumeFile(for: id))
  }

  private func parseMeta(_ task: URLSessionTask) -> (id: String, dest: URL?)? {
    guard let desc = task.taskDescription else { return nil }
    let parts = desc.split(separator: "|", maxSplits: 1).map(String.init)
    guard let id = parts.first, !id.isEmpty else { return nil }
    let dest = parts.count > 1 ? URL(fileURLWithPath: parts[1]) : destinations[id]
    return (id, dest)
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    guard let meta = parseMeta(downloadTask) else { return }
    let now = CFAbsoluteTimeGetCurrent()

    lock.lock()
    let prev = lastTick[meta.id]
    let dt = prev != nil ? now - prev!.time : 1.0
    if dt < 0.35 && totalBytesWritten < totalBytesExpectedToWrite {
      lock.unlock()
      return
    }
    let deltaBytes = prev != nil ? max(0, totalBytesWritten - prev!.bytes) : bytesWritten
    let speed = dt > 0.05 ? Double(deltaBytes) / dt : 0
    lastTick[meta.id] = (now, totalBytesWritten)
    lock.unlock()

    onEvent?("onDownloadProgress", [
      "id": meta.id,
      "bytesWritten": Double(totalBytesWritten),
      "totalBytes": Double(max(totalBytesExpectedToWrite, 0)),
      "speedBytesPerSec": speed,
    ])
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    guard let meta = parseMeta(downloadTask), let destination = meta.dest else { return }
    do {
      let fm = FileManager.default
      try fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
      if fm.fileExists(atPath: destination.path) {
        try fm.removeItem(at: destination)
      }
      try fm.moveItem(at: location, to: destination)
      let attrs = try? fm.attributesOfItem(atPath: destination.path)
      let size = (attrs?[.size] as? NSNumber)?.doubleValue ?? 0

      lock.lock()
      activeTasks.removeValue(forKey: meta.id)
      destinations.removeValue(forKey: meta.id)
      lastTick.removeValue(forKey: meta.id)
      lock.unlock()
      try? fm.removeItem(at: resumeFile(for: meta.id))

      onEvent?("onDownloadCompleted", [
        "id": meta.id,
        "path": destination.path,
        "totalBytes": size,
      ])
    } catch {
      onEvent?("onDownloadFailed", [
        "id": meta.id,
        "error": error.localizedDescription,
      ])
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let error else { return }
    let nsError = error as NSError
    guard let meta = parseMeta(task) else { return }

    // Persist resumeData when available (e.g. network drop while outside on cellular/VPN).
    if let resumeData = nsError.userInfo[NSURLSessionDownloadTaskResumeData] as? Data, !resumeData.isEmpty {
      try? resumeData.write(to: resumeFile(for: meta.id), options: .atomic)
    }

    lock.lock()
    activeTasks.removeValue(forKey: meta.id)
    lastTick.removeValue(forKey: meta.id)
    lock.unlock()

    // Explicit cancellation from pause() or cancel() is already handled.
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
      return
    }

    onEvent?("onDownloadFailed", [
      "id": meta.id,
      "error": error.localizedDescription,
      "resumable": FileManager.default.fileExists(atPath: resumeFile(for: meta.id).path),
    ])
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    DispatchQueue.main.async { [weak self] in
      self?.backgroundCompletionHandler?()
      self?.backgroundCompletionHandler = nil
    }
  }
}

public class VisalisDownloaderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VisalisDownloader")

    Events("onDownloadProgress", "onDownloadCompleted", "onDownloadFailed", "onDownloadPaused")

    OnCreate {
      BackgroundDownloadManager.shared.onEvent = { [weak self] name, payload in
        self?.sendEvent(name, payload)
      }
      BackgroundDownloadManager.shared.ensureSession()
    }

    AsyncFunction("startDownload") { (id: String, url: String, destinationPath: String, headers: [String: String], wifiOnly: Bool) in
      try BackgroundDownloadManager.shared.start(
        id: id,
        urlString: url,
        destinationPath: destinationPath,
        headers: headers,
        wifiOnly: wifiOnly
      )
    }

    Function("pauseDownload") { (id: String) in
      BackgroundDownloadManager.shared.pause(id: id)
    }

    Function("cancelDownload") { (id: String) in
      BackgroundDownloadManager.shared.cancel(id: id)
    }
  }
}
