import AVFoundation
import ExpoModulesCore
import MediaPlayer
import UIKit

/// Unified native video player ExpoView hosting MPVKit (libmpv + FFmpeg + VideoToolbox + libass)
/// as the primary full-codec engine with automatic AVPlayer handoff for native PiP & AirPlay.
final class VisalisPlayerView: ExpoView, VisalisPlayerBackendDelegate {
  let onStatus = EventDispatcher()
  let onTracks = EventDispatcher()
  let onEnded = EventDispatcher()
  let onError = EventDispatcher()

  private var backend: VisalisPlayerBackend?
  private var currentUrl: String = ""
  private var fallbackPipUrl: String = ""
  private var currentHeaders: [String: String] = [:]
  private var currentExternalSubs: [[String: String]] = []
  private var preferredEngine: String = "mpv"
  private var currentPaused: Bool = false
  private var currentRate: Double = 1.0
  private var currentAspect: String = "fit"
  private var lastPosition: Double = 0
  private var lastDuration: Double = 0
  private var mediaTitle: String = ""
  private var mediaSubtitle: String = ""

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .black
    clipsToBounds = true
    configureAudioSession()
    configureRemoteCommands()
  }

  deinit {
    teardownRemoteCommands()
    backend?.teardown()
    backend = nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    backend?.resize(to: bounds)
  }

  private func configureAudioSession() {
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .moviePlayback, options: [])
    try? session.setActive(true)
  }

  private func makeBackend(for engine: String) -> VisalisPlayerBackend {
    VisalisMPVRegistry.ensureRegistered()
    if engine != "avplayer", let mpv = VisalisMPVRegistry.makeBackend?() {
      return mpv
    }
    return AVPlayerBackend()
  }

  func setSource(
    urlString: String,
    pipUrlString: String,
    headers: [String: String],
    startPositionSec: Double,
    externalSubtitles: [[String: String]],
    engine: String,
    title: String,
    subtitle: String
  ) {
    guard !urlString.isEmpty else { return }
    let engineChanged = engine != preferredEngine
    let urlChanged = urlString != currentUrl
    mediaTitle = title
    mediaSubtitle = subtitle
    fallbackPipUrl = pipUrlString
    currentHeaders = headers
    currentExternalSubs = externalSubtitles
    preferredEngine = engine

    if !urlChanged && !engineChanged && backend != nil {
      updateNowPlaying()
      return
    }

    currentUrl = urlString
    let resumeAt = urlChanged ? max(0, startPositionSec) : lastPosition
    switchToBackend(engine: engine, url: urlString, startAt: resumeAt, startPip: false)
  }

  private func switchToBackend(engine: String, url: String, startAt: Double, startPip: Bool) {
    backend?.teardown()
    let next = makeBackend(for: engine)
    next.delegate = self
    next.attach(to: self)
    next.resize(to: bounds)
    next.setAspectMode(currentAspect)
    next.setRate(currentRate)
    next.setPaused(currentPaused)
    if startPip, let av = next as? AVPlayerBackend {
      av.requestAutoStartPipOnReady()
    }
    backend = next
    next.load(
      urlString: url,
      headers: currentHeaders,
      startPositionSec: startAt,
      externalSubtitles: currentExternalSubs
    )
    updateNowPlaying()
  }

  func setPaused(_ paused: Bool) {
    currentPaused = paused
    backend?.setPaused(paused)
    updateNowPlaying()
  }

  func setRate(_ rate: Double) {
    currentRate = rate
    backend?.setRate(rate)
    updateNowPlaying()
  }

  func seekTo(_ seconds: Double) {
    lastPosition = max(0, seconds)
    backend?.seek(to: lastPosition)
    updateNowPlaying()
  }

  func selectAudioTrack(_ id: Int) {
    backend?.selectAudioTrack(id: id)
  }

  func selectSubtitleTrack(_ id: Int) {
    backend?.selectSubtitleTrack(id: id)
  }

  func addExternalSubtitle(url: String, title: String, language: String) {
    backend?.addExternalSubtitle(urlString: url, title: title, language: language)
  }

  func setAspectMode(_ mode: String) {
    currentAspect = mode
    backend?.setAspectMode(mode)
  }

  func setSubtitleScale(_ scale: Double) {
    backend?.setSubtitleScale(scale)
  }

  func setSubtitleDelay(_ seconds: Double) {
    backend?.setSubtitleDelay(seconds)
  }

  func togglePictureInPicture() {
    if let backend, backend.togglePictureInPicture() {
      return
    }
    // Seamless handoff from MPV to AVPlayer (using HLS fallback if provided for MKV streams) so PiP works everywhere.
    let targetUrl = !fallbackPipUrl.isEmpty ? fallbackPipUrl : currentUrl
    guard !targetUrl.isEmpty else { return }
    preferredEngine = "avplayer"
    switchToBackend(engine: "avplayer", url: targetUrl, startAt: lastPosition, startPip: true)
  }

  // MARK: - VisalisPlayerBackendDelegate

  func backend(_ backend: VisalisPlayerBackend, didUpdateStatus status: VisalisPlayerStatus) {
    lastPosition = status.position
    lastDuration = status.duration
    onStatus(status.toDictionary())
    updateNowPlaying()
  }

  func backend(
    _ backend: VisalisPlayerBackend,
    didUpdateTracks audio: [VisalisTrackInfo],
    subtitles: [VisalisTrackInfo],
    selectedAudioId: Int,
    selectedSubtitleId: Int
  ) {
    onTracks([
      "audio": audio.map { $0.toDictionary() },
      "subtitles": subtitles.map { $0.toDictionary() },
      "selectedAudioId": selectedAudioId,
      "selectedSubtitleId": selectedSubtitleId,
    ])
  }

  func backendDidFinishPlayback(_ backend: VisalisPlayerBackend) {
    onEnded([:])
  }

  func backend(_ backend: VisalisPlayerBackend, didFail message: String) {
    // If AVPlayer fails (e.g. MKV/HEVC/DTS container), automatically fall back to MPVKit if available.
    VisalisMPVRegistry.ensureRegistered()
    if backend.engineName == "avplayer" && !currentUrl.isEmpty && VisalisMPVRegistry.makeBackend != nil {
      preferredEngine = "mpv"
      switchToBackend(engine: "mpv", url: currentUrl, startAt: lastPosition, startPip: false)
      return
    }
    onError(["message": message])
  }

  // MARK: - Lock Screen & Control Center (AirPods / Remote Controls)

  private func configureRemoteCommands() {
    let center = MPRemoteCommandCenter.shared()
    center.playCommand.isEnabled = true
    center.pauseCommand.isEnabled = true
    center.togglePlayPauseCommand.isEnabled = true
    center.skipForwardCommand.isEnabled = true
    center.skipForwardCommand.preferredIntervals = [10]
    center.skipBackwardCommand.isEnabled = true
    center.skipBackwardCommand.preferredIntervals = [10]
    center.changePlaybackPositionCommand.isEnabled = true

    center.playCommand.addTarget { [weak self] _ in
      self?.setPaused(false)
      return .success
    }
    center.pauseCommand.addTarget { [weak self] _ in
      self?.setPaused(true)
      return .success
    }
    center.togglePlayPauseCommand.addTarget { [weak self] _ in
      guard let self else { return .commandFailed }
      self.setPaused(!self.currentPaused)
      return .success
    }
    center.skipForwardCommand.addTarget { [weak self] event in
      guard let self else { return .commandFailed }
      let delta = (event as? MPSkipIntervalCommandEvent)?.interval ?? 10
      self.seekTo(self.lastPosition + delta)
      return .success
    }
    center.skipBackwardCommand.addTarget { [weak self] event in
      guard let self else { return .commandFailed }
      let delta = (event as? MPSkipIntervalCommandEvent)?.interval ?? 10
      self.seekTo(self.lastPosition - delta)
      return .success
    }
    center.changePlaybackPositionCommand.addTarget { [weak self] event in
      guard let self, let posEvent = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
      self.seekTo(posEvent.positionTime)
      return .success
    }
  }

  private func teardownRemoteCommands() {
    let center = MPRemoteCommandCenter.shared()
    center.playCommand.removeTarget(nil)
    center.pauseCommand.removeTarget(nil)
    center.togglePlayPauseCommand.removeTarget(nil)
    center.skipForwardCommand.removeTarget(nil)
    center.skipBackwardCommand.removeTarget(nil)
    center.changePlaybackPositionCommand.removeTarget(nil)
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
  }

  private func updateNowPlaying() {
    guard !mediaTitle.isEmpty else { return }
    var info: [String: Any] = [
      MPMediaItemPropertyTitle: mediaTitle,
      MPNowPlayingInfoPropertyElapsedPlaybackTime: lastPosition,
      MPNowPlayingInfoPropertyPlaybackRate: currentPaused ? 0.0 : currentRate,
    ]
    if !mediaSubtitle.isEmpty {
      info[MPMediaItemPropertyArtist] = mediaSubtitle
    }
    if lastDuration > 0 {
      info[MPMediaItemPropertyPlaybackDuration] = lastDuration
    }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }
}

public class VisalisPlayerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VisalisPlayer")

    OnCreate {
      VisalisMPVRegistry.ensureRegistered()
    }

    Function("supportsMpv") { () -> Bool in
      VisalisMPVRegistry.ensureRegistered()
      return VisalisMPVRegistry.makeBackend != nil
    }

    View(VisalisPlayerView.self) {
      Events("onStatus", "onTracks", "onEnded", "onError")

      Prop("source") { (view: VisalisPlayerView, source: [String: Any]?) in
        guard let source, let url = source["url"] as? String else { return }
        let pipUrl = (source["pipUrl"] as? String) ?? ""
        let headers = (source["headers"] as? [String: String]) ?? [:]
        let startPosition = (source["startPositionSec"] as? Double) ?? 0
        let externalSubs = (source["externalSubtitles"] as? [[String: String]]) ?? []
        let engine = (source["engine"] as? String) ?? "mpv"
        let title = (source["title"] as? String) ?? ""
        let subtitle = (source["subtitle"] as? String) ?? ""
        view.setSource(
          urlString: url,
          pipUrlString: pipUrl,
          headers: headers,
          startPositionSec: startPosition,
          externalSubtitles: externalSubs,
          engine: engine,
          title: title,
          subtitle: subtitle
        )
      }

      Prop("paused") { (view: VisalisPlayerView, paused: Bool) in
        view.setPaused(paused)
      }

      Prop("rate") { (view: VisalisPlayerView, rate: Double) in
        view.setRate(rate)
      }

      Prop("aspectMode") { (view: VisalisPlayerView, mode: String?) in
        view.setAspectMode(mode ?? "fit")
      }

      AsyncFunction("seekTo") { (view: VisalisPlayerView, seconds: Double) in
        view.seekTo(seconds)
      }

      AsyncFunction("togglePictureInPicture") { (view: VisalisPlayerView) in
        view.togglePictureInPicture()
      }

      AsyncFunction("selectAudioTrack") { (view: VisalisPlayerView, id: Int) in
        view.selectAudioTrack(id)
      }

      AsyncFunction("selectSubtitleTrack") { (view: VisalisPlayerView, id: Int) in
        view.selectSubtitleTrack(id)
      }

      AsyncFunction("addExternalSubtitle") { (view: VisalisPlayerView, url: String, title: String, language: String) in
        view.addExternalSubtitle(url: url, title: title, language: language)
      }

      AsyncFunction("setSubtitleScale") { (view: VisalisPlayerView, scale: Double) in
        view.setSubtitleScale(scale)
      }

      AsyncFunction("setSubtitleDelay") { (view: VisalisPlayerView, seconds: Double) in
        view.setSubtitleDelay(seconds)
      }
    }
  }
}
