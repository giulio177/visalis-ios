import Foundation
import UIKit
internal import VisalisNative

#if canImport(Libmpv)
import Libmpv

@objc(VisalisMPVBootstrap)
public final class VisalisMPVBootstrap: NSObject {
  @objc public static func register() {
    VisalisMPVRegistry.makeBackend = { MPVPlayerBackend() }
  }
}

/// Full-codec hardware-accelerated video backend built on MPVKit (libmpv + FFmpeg + VideoToolbox + libass + MoltenVK).
final class MPVPlayerBackend: VisalisPlayerBackend {
  let engineName = "mpv"
  weak var delegate: VisalisPlayerBackendDelegate?

  private let metalLayer = VisalisMetalLayer()
  private let queue = DispatchQueue(label: "io.github.giulio177.visalis.mpv", qos: .userInitiated)
  private var mpv: OpaquePointer?

  private var position: Double = 0
  private var duration: Double = 0
  private var cacheDuration: Double = 0
  private var isPausedState: Bool = false
  private var isBuffering: Bool = true
  private var isHdr: Bool = false
  private var desiredPaused: Bool = false
  private var desiredRate: Double = 1.0
  private var pendingStartSec: Double = 0
  private var pendingExternalSubs: [[String: String]] = []
  private var didEmitEof: Bool = false
  private var lastStatusEmit: CFAbsoluteTime = 0
  private var isTornDown: Bool = false
  private weak var containerView: UIView?

  func attach(to container: UIView) {
    containerView = container
    metalLayer.frame = container.bounds
    metalLayer.contentsScale = UIScreen.main.nativeScale
    metalLayer.framebufferOnly = true
    metalLayer.backgroundColor = UIColor.black.cgColor
    container.layer.addSublayer(metalLayer)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleDidEnterBackground),
      name: UIApplication.didEnterBackgroundNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleWillEnterForeground),
      name: UIApplication.willEnterForegroundNotification,
      object: nil
    )

    queue.async { [weak self] in
      self?.initializeMpv()
    }
  }

  func resize(to bounds: CGRect) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    metalLayer.frame = bounds
    CATransaction.commit()
  }

  func load(urlString: String, headers: [String: String], startPositionSec: Double, externalSubtitles: [[String: String]]) {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      self.pendingStartSec = max(0, startPositionSec)
      self.pendingExternalSubs = externalSubtitles
      self.didEmitEof = false
      self.isBuffering = true

      if !headers.isEmpty && !urlString.hasPrefix("file://") && !urlString.hasPrefix("/") {
        let joined = headers.map { "\($0.key): \($0.value)" }.joined(separator: ",")
        mpv_set_property_string(mpv, "http-header-fields", joined)
      } else {
        mpv_set_property_string(mpv, "http-header-fields", "")
      }

      if self.pendingStartSec > 1.0 {
        mpv_set_property_string(mpv, "start", String(format: "%.2f", self.pendingStartSec))
      } else {
        mpv_set_property_string(mpv, "start", "0")
      }

      let resolvedUrl = urlString.hasPrefix("/") ? URL(fileURLWithPath: urlString).absoluteString : urlString
      self.runCommand(["loadfile", resolvedUrl, "replace"])
      var pauseFlag: Int32 = self.desiredPaused ? 1 : 0
      mpv_set_property(mpv, "pause", MPV_FORMAT_FLAG, &pauseFlag)
      var speed = self.desiredRate
      mpv_set_property(mpv, "speed", MPV_FORMAT_DOUBLE, &speed)
    }
  }

  func setPaused(_ paused: Bool) {
    desiredPaused = paused
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      var flag: Int32 = paused ? 1 : 0
      mpv_set_property(mpv, "pause", MPV_FORMAT_FLAG, &flag)
    }
  }

  func setRate(_ rate: Double) {
    let clamped = max(0.5, min(2.0, rate))
    desiredRate = clamped
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      var val = clamped
      mpv_set_property(mpv, "speed", MPV_FORMAT_DOUBLE, &val)
    }
  }

  func seek(to seconds: Double) {
    let target = max(0, seconds)
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      self.didEmitEof = false
      self.runCommand(["seek", String(format: "%.3f", target), "absolute", "exact"])
      _ = mpv
    }
  }

  func selectAudioTrack(id: Int) {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      mpv_set_property_string(mpv, "aid", id < 0 ? "no" : String(id))
      self.emitTrackList()
    }
  }

  func selectSubtitleTrack(id: Int) {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      mpv_set_property_string(mpv, "sid", id < 0 ? "no" : String(id))
      self.emitTrackList()
    }
  }

  func addExternalSubtitle(urlString: String, title: String, language: String) {
    queue.async { [weak self] in
      guard let self, self.mpv != nil, !self.isTornDown else { return }
      let resolved = urlString.hasPrefix("/") ? URL(fileURLWithPath: urlString).absoluteString : urlString
      self.runCommand(["sub-add", resolved, "auto", title, language])
    }
  }

  func setAspectMode(_ mode: String) {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      var panscan: Double = (mode == "fill") ? 1.0 : 0.0
      mpv_set_property(mpv, "panscan", MPV_FORMAT_DOUBLE, &panscan)
    }
  }

  func setSubtitleScale(_ scale: Double) {
    let clamped = max(0.5, min(2.0, scale))
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      var val = clamped
      mpv_set_property(mpv, "sub-scale", MPV_FORMAT_DOUBLE, &val)
    }
  }

  func setSubtitleDelay(_ seconds: Double) {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      var val = seconds
      mpv_set_property(mpv, "sub-delay", MPV_FORMAT_DOUBLE, &val)
    }
  }

  func togglePictureInPicture() -> Bool {
    // Native PiP is handled via AVPlayer handoff in VisalisPlayerView.
    return false
  }

  func teardown() {
    NotificationCenter.default.removeObserver(self)
    metalLayer.removeFromSuperlayer()
    queue.sync {
      self.isTornDown = true
      if let mpv = self.mpv {
        mpv_set_wakeup_callback(mpv, nil, nil)
        mpv_terminate_destroy(mpv)
        self.mpv = nil
      }
    }
  }

  deinit {
    if !isTornDown {
      teardown()
    }
  }

  @objc private func handleDidEnterBackground() {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      // Pause video decoding in background to avoid iOS Metal background execution termination.
      var pauseFlag: Int32 = 1
      mpv_set_property(mpv, "pause", MPV_FORMAT_FLAG, &pauseFlag)
      mpv_set_property_string(mpv, "vid", "no")
    }
  }

  @objc private func handleWillEnterForeground() {
    queue.async { [weak self] in
      guard let self, let mpv = self.mpv, !self.isTornDown else { return }
      mpv_set_property_string(mpv, "vid", "auto")
      var pauseFlag: Int32 = self.desiredPaused ? 1 : 0
      mpv_set_property(mpv, "pause", MPV_FORMAT_FLAG, &pauseFlag)
    }
  }

  private func initializeMpv() {
    guard let ctx = mpv_create() else {
      notifyError("Failed to create libmpv context")
      return
    }
    mpv = ctx

    var wid = Int64(bitPattern: UInt64(UInt(bitPattern: Unmanaged.passUnretained(metalLayer).toOpaque())))
    mpv_set_option(ctx, "wid", MPV_FORMAT_INT64, &wid)

    mpv_set_option_string(ctx, "vo", "gpu-next")
    mpv_set_option_string(ctx, "gpu-api", "vulkan")
    mpv_set_option_string(ctx, "gpu-context", "moltenvk")
    mpv_set_option_string(ctx, "hwdec", "videotoolbox")
    mpv_set_option_string(ctx, "video-rotate", "no")
    mpv_set_option_string(ctx, "keep-open", "yes")
    mpv_set_option_string(ctx, "subs-match-os-language", "yes")
    mpv_set_option_string(ctx, "subs-fallback", "yes")
    mpv_set_option_string(ctx, "sub-auto", "fuzzy")
    mpv_set_option_string(ctx, "cache", "yes")
    mpv_set_option_string(ctx, "demuxer-max-bytes", "150MiB")
    mpv_set_option_string(ctx, "demuxer-max-back-bytes", "50MiB")
    mpv_set_option_string(ctx, "audio-client-name", "Visalis")
    mpv_set_option_string(ctx, "target-colorspace-hint", "yes")
    mpv_request_log_messages(ctx, "warn")

    let initStatus = mpv_initialize(ctx)
    if initStatus < 0 {
      notifyError("libmpv init failed: \(String(cString: mpv_error_string(initStatus)))")
      return
    }

    mpv_observe_property(ctx, 1, "time-pos", MPV_FORMAT_DOUBLE)
    mpv_observe_property(ctx, 2, "duration", MPV_FORMAT_DOUBLE)
    mpv_observe_property(ctx, 3, "pause", MPV_FORMAT_FLAG)
    mpv_observe_property(ctx, 4, "paused-for-cache", MPV_FORMAT_FLAG)
    mpv_observe_property(ctx, 5, "demuxer-cache-duration", MPV_FORMAT_DOUBLE)
    mpv_observe_property(ctx, 6, "eof-reached", MPV_FORMAT_FLAG)
    mpv_observe_property(ctx, 7, "track-list/count", MPV_FORMAT_INT64)
    mpv_observe_property(ctx, 8, "video-params/sig-peak", MPV_FORMAT_DOUBLE)

    let opaqueSelf = Unmanaged.passUnretained(self).toOpaque()
    mpv_set_wakeup_callback(ctx, { userData in
      guard let userData else { return }
      let backend = Unmanaged<MPVPlayerBackend>.fromOpaque(userData).takeUnretainedValue()
      backend.drainEvents()
    }, opaqueSelf)
  }

  private func drainEvents() {
    queue.async { [weak self] in
      guard let self, !self.isTornDown else { return }
      while let mpv = self.mpv, !self.isTornDown {
        guard let event = mpv_wait_event(mpv, 0) else { break }
        let eventId = event.pointee.event_id
        if eventId == MPV_EVENT_NONE { break }

        switch eventId {
        case MPV_EVENT_FILE_LOADED:
          self.isBuffering = false
          self.attachPendingExternalSubtitles()
          self.emitTrackList()
          self.emitStatus(force: true)

        case MPV_EVENT_PROPERTY_CHANGE:
          guard let dataPtr = event.pointee.data else { break }
          let prop = dataPtr.assumingMemoryBound(to: mpv_event_property.self).pointee
          let name = String(cString: prop.name)
          self.handlePropertyChange(name: name, property: prop)

        case MPV_EVENT_END_FILE:
          if let endPtr = event.pointee.data {
            let endFile = endPtr.assumingMemoryBound(to: mpv_event_end_file.self).pointee
            if endFile.reason == MPV_END_FILE_REASON_ERROR {
              let errText = String(cString: mpv_error_string(endFile.error))
              self.notifyError("Playback error: \(errText)")
            } else if endFile.reason == MPV_END_FILE_REASON_EOF && !self.didEmitEof {
              self.didEmitEof = true
              DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.delegate?.backendDidFinishPlayback(self)
              }
            }
          }

        case MPV_EVENT_SHUTDOWN:
          return

        default:
          break
        }
      }
    }
  }

  private func handlePropertyChange(name: String, property: mpv_event_property) {
    switch name {
    case "time-pos":
      if property.format == MPV_FORMAT_DOUBLE, let ptr = property.data {
        let val = ptr.assumingMemoryBound(to: Double.self).pointee
        if val.isFinite { position = val }
        emitStatus(force: false)
      }

    case "duration":
      if property.format == MPV_FORMAT_DOUBLE, let ptr = property.data {
        let val = ptr.assumingMemoryBound(to: Double.self).pointee
        if val.isFinite && val > 0 { duration = val }
        emitStatus(force: true)
      }

    case "pause":
      if property.format == MPV_FORMAT_FLAG, let ptr = property.data {
        isPausedState = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
        emitStatus(force: true)
      }

    case "paused-for-cache":
      if property.format == MPV_FORMAT_FLAG, let ptr = property.data {
        isBuffering = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
        emitStatus(force: true)
      }

    case "demuxer-cache-duration":
      if property.format == MPV_FORMAT_DOUBLE, let ptr = property.data {
        let val = ptr.assumingMemoryBound(to: Double.self).pointee
        if val.isFinite && val >= 0 { cacheDuration = val }
      }

    case "eof-reached":
      if property.format == MPV_FORMAT_FLAG, let ptr = property.data {
        let eof = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
        if eof && !didEmitEof {
          didEmitEof = true
          DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.delegate?.backendDidFinishPlayback(self)
          }
        }
      }

    case "track-list/count":
      emitTrackList()

    case "video-params/sig-peak":
      if property.format == MPV_FORMAT_DOUBLE, let ptr = property.data {
        let peak = ptr.assumingMemoryBound(to: Double.self).pointee
        DispatchQueue.main.async { [weak self] in
          guard let self else { return }
          let maxEdr = self.containerView?.window?.screen.potentialEDRHeadroom ?? 1.0
          self.isHdr = peak > 1.0 && maxEdr > 1.0
          self.emitStatus(force: true)
        }
      }

    default:
      break
    }
  }

  private func attachPendingExternalSubtitles() {
    guard !pendingExternalSubs.isEmpty else { return }
    let subs = pendingExternalSubs
    pendingExternalSubs = []
    for sub in subs {
      guard let url = sub["url"], !url.isEmpty else { continue }
      let title = sub["title"] ?? "Subtitle"
      let lang = sub["language"] ?? ""
      let resolved = url.hasPrefix("/") ? URL(fileURLWithPath: url).absoluteString : url
      runCommand(["sub-add", resolved, "auto", title, lang])
    }
  }

  private func emitTrackList() {
    guard let mpv else { return }
    guard let cStr = mpv_get_property_string(mpv, "track-list") else { return }
    defer { mpv_free(cStr) }
    let jsonStr = String(cString: cStr)
    guard let data = jsonStr.data(using: .utf8),
          let rawList = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
      return
    }

    var audio: [VisalisTrackInfo] = []
    var subtitles: [VisalisTrackInfo] = []
    var selectedAudioId = -1
    var selectedSubtitleId = -1

    for entry in rawList {
      guard let type = entry["type"] as? String,
            let id = entry["id"] as? Int else { continue }
      let lang = (entry["lang"] as? String) ?? ""
      let rawTitle = (entry["title"] as? String) ?? ""
      let codec = (entry["codec"] as? String) ?? ""
      let selected = (entry["selected"] as? Bool) ?? false
      let external = (entry["external"] as? Bool) ?? false

      let displayTitle: String
      if !rawTitle.isEmpty && !lang.isEmpty {
        displayTitle = "\(rawTitle) (\(lang.uppercased()))"
      } else if !rawTitle.isEmpty {
        displayTitle = rawTitle
      } else if !lang.isEmpty {
        displayTitle = lang.uppercased()
      } else {
        displayTitle = "Track \(id)"
      }

      let info = VisalisTrackInfo(
        id: id,
        title: displayTitle,
        language: lang,
        codec: codec,
        selected: selected,
        external: external
      )

      if type == "audio" {
        audio.append(info)
        if selected { selectedAudioId = id }
      } else if type == "sub" {
        subtitles.append(info)
        if selected { selectedSubtitleId = id }
      }
    }

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.delegate?.backend(
        self,
        didUpdateTracks: audio,
        subtitles: subtitles,
        selectedAudioId: selectedAudioId,
        selectedSubtitleId: selectedSubtitleId
      )
    }
  }

  private func emitStatus(force: Bool) {
    let now = CFAbsoluteTimeGetCurrent()
    if !force && now - lastStatusEmit < 0.35 { return }
    lastStatusEmit = now
    let status = VisalisPlayerStatus(
      position: position,
      duration: duration,
      bufferedPosition: min(duration > 0 ? duration : .greatestFiniteMagnitude, position + cacheDuration),
      isPlaying: !isPausedState,
      isBuffering: isBuffering,
      isPipPossible: true, // VisalisPlayerView supports PiP via AVPlayer handoff
      isPipActive: false,
      isHdr: isHdr,
      activeEngine: engineName
    )
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.delegate?.backend(self, didUpdateStatus: status)
    }
  }

  private func runCommand(_ args: [String]) {
    guard let mpv else { return }
    var cStrings: [UnsafeMutablePointer<CChar>?] = args.map { strdup($0) }
    cStrings.append(nil)
    defer {
      for ptr in cStrings where ptr != nil {
        free(ptr)
      }
    }
    var constArgs: [UnsafePointer<CChar>?] = cStrings.map { UnsafePointer($0) }
    _ = constArgs.withUnsafeMutableBufferPointer { buf in
      mpv_command(mpv, buf.baseAddress)
    }
  }

  private func notifyError(_ message: String) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.delegate?.backend(self, didFail: message)
    }
  }
}
#endif
