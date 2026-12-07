import AVFoundation
import AVKit
import Foundation
import UIKit

/// Native Apple AVPlayer backend with AVPictureInPictureController and AirPlay external playback.
/// Used directly for Apple-native streams (MP4/HLS) or automatically for PiP / AirPlay handoff.
final class AVPlayerBackend: NSObject, VisalisPlayerBackend, AVPictureInPictureControllerDelegate {
  let engineName = "avplayer"
  weak var delegate: VisalisPlayerBackendDelegate?

  private let playerLayer = AVPlayerLayer()
  private var player: AVPlayer?
  private var timeObserver: Any?
  private var statusObservation: NSKeyValueObservation?
  private var endObserver: NSObjectProtocol?
  private var pipController: AVPictureInPictureController?
  private var pipActive = false
  private var pendingStartPip = false

  private var desiredPaused = false
  private var desiredRate: Float = 1.0
  private var pendingSeekSec: Double = 0
  private var selectedAudioId = -1
  private var selectedSubtitleId = -1

  func attach(to container: UIView) {
    playerLayer.videoGravity = .resizeAspect
    playerLayer.frame = container.bounds
    container.layer.addSublayer(playerLayer)
  }

  func resize(to bounds: CGRect) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    playerLayer.frame = bounds
    CATransaction.commit()
  }

  func load(urlString: String, headers: [String: String], startPositionSec: Double, externalSubtitles: [[String: String]]) {
    teardownPlayerOnly()
    let url: URL?
    if urlString.hasPrefix("file://") {
      url = URL(string: urlString)
    } else if urlString.hasPrefix("/") {
      url = URL(fileURLWithPath: urlString)
    } else {
      url = URL(string: urlString)
    }
    guard let url else {
      delegate?.backend(self, didFail: "Invalid media URL")
      return
    }

    pendingSeekSec = max(0, startPositionSec)
    var options: [String: Any] = [:]
    if !headers.isEmpty && !url.isFileURL {
      options["AVURLAssetHTTPHeaderFieldsKey"] = headers
    }
    let asset = AVURLAsset(url: url, options: options)
    let item = AVPlayerItem(asset: asset)
    let avPlayer = AVPlayer(playerItem: item)
    avPlayer.allowsExternalPlayback = true
    avPlayer.usesExternalPlaybackWhileExternalScreenIsActive = true

    player = avPlayer
    playerLayer.player = avPlayer

    if AVPictureInPictureController.isPictureInPictureSupported() {
      pipController = AVPictureInPictureController(playerLayer: playerLayer)
      pipController?.delegate = self
      pipController?.canStartPictureInPictureAutomaticallyFromInline = true
    }

    statusObservation = item.observe(\.status, options: [.new]) { [weak self] observed, _ in
      guard let self else { return }
      DispatchQueue.main.async {
        switch observed.status {
        case .readyToPlay:
          if self.pendingSeekSec > 0.5 {
            self.seek(to: self.pendingSeekSec)
            self.pendingSeekSec = 0
          }
          if !self.desiredPaused {
            avPlayer.playImmediately(atRate: self.desiredRate)
          }
          self.emitTracks(for: observed)
          if self.pendingStartPip {
            self.pendingStartPip = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
              _ = self.togglePictureInPicture()
            }
          }
        case .failed:
          self.delegate?.backend(self, didFail: observed.error?.localizedDescription ?? "AVPlayer failed")
        default:
          break
        }
      }
    }

    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.delegate?.backendDidFinishPlayback(self)
    }

    let interval = CMTime(seconds: 0.4, preferredTimescale: 600)
    timeObserver = avPlayer.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
      guard let self, let currentItem = avPlayer.currentItem else { return }
      let pos = time.seconds.isFinite ? time.seconds : 0
      let rawDur = currentItem.duration.seconds
      let dur = rawDur.isFinite && rawDur > 0 ? rawDur : 0
      var buffered = pos
      if let range = currentItem.loadedTimeRanges.first?.timeRangeValue {
        let end = CMTimeAdd(range.start, range.duration).seconds
        if end.isFinite { buffered = max(pos, end) }
      }
      let buffering = currentItem.isPlaybackBufferEmpty && avPlayer.timeControlStatus == .waitingToPlayAtSpecifiedRate
      let status = VisalisPlayerStatus(
        position: pos,
        duration: dur,
        bufferedPosition: buffered,
        isPlaying: avPlayer.rate > 0,
        isBuffering: buffering,
        isPipPossible: self.pipController?.isPictureInPicturePossible ?? false,
        isPipActive: self.pipActive,
        isHdr: false,
        activeEngine: self.engineName
      )
      self.delegate?.backend(self, didUpdateStatus: status)
    }
  }

  func requestAutoStartPipOnReady() {
    pendingStartPip = true
  }

  func setPaused(_ paused: Bool) {
    desiredPaused = paused
    guard let player else { return }
    if paused {
      player.pause()
    } else {
      player.playImmediately(atRate: desiredRate)
    }
  }

  func setRate(_ rate: Double) {
    desiredRate = Float(max(0.5, min(2.0, rate)))
    if let player, !desiredPaused {
      player.rate = desiredRate
    }
  }

  func seek(to seconds: Double) {
    let target = max(0, seconds)
    guard let player else {
      pendingSeekSec = target
      return
    }
    let cm = CMTime(seconds: target, preferredTimescale: 600)
    player.seek(to: cm, toleranceBefore: .zero, toleranceAfter: .zero)
  }

  func selectAudioTrack(id: Int) {
    guard let item = player?.currentItem else { return }
    Task {
      guard let group = try? await item.asset.loadMediaSelectionGroup(for: .audible) else { return }
      await MainActor.run {
        if id >= 0 && id < group.options.count {
          item.select(group.options[id], in: group)
          self.selectedAudioId = id
          self.emitTracks(for: item)
        }
      }
    }
  }

  func selectSubtitleTrack(id: Int) {
    guard let item = player?.currentItem else { return }
    Task {
      guard let group = try? await item.asset.loadMediaSelectionGroup(for: .legible) else { return }
      await MainActor.run {
        if id < 0 {
          item.select(nil, in: group)
          self.selectedSubtitleId = -1
        } else if id < group.options.count {
          item.select(group.options[id], in: group)
          self.selectedSubtitleId = id
        }
        self.emitTracks(for: item)
      }
    }
  }

  func addExternalSubtitle(urlString: String, title: String, language: String) {
    // AVPlayer handles embedded/HLS WebVTT subtitle renditions directly.
  }

  func setAspectMode(_ mode: String) {
    playerLayer.videoGravity = (mode == "fill") ? .resizeAspectFill : .resizeAspect
  }

  func setSubtitleScale(_ scale: Double) {}
  func setSubtitleDelay(_ seconds: Double) {}

  func togglePictureInPicture() -> Bool {
    guard let pipController else { return false }
    if pipController.isPictureInPictureActive {
      pipController.stopPictureInPicture()
      return true
    }
    if pipController.isPictureInPicturePossible {
      pipController.startPictureInPicture()
      return true
    }
    return false
  }

  func teardown() {
    teardownPlayerOnly()
    playerLayer.removeFromSuperlayer()
  }

  private func teardownPlayerOnly() {
    if let observer = timeObserver, let player {
      player.removeTimeObserver(observer)
    }
    timeObserver = nil
    statusObservation?.invalidate()
    statusObservation = nil
    if let endObserver {
      NotificationCenter.default.removeObserver(endObserver)
    }
    endObserver = nil
    pipController = nil
    pipActive = false
    player?.pause()
    player = nil
    playerLayer.player = nil
  }

  private func emitTracks(for item: AVPlayerItem) {
    Task {
      let audioGroup = try? await item.asset.loadMediaSelectionGroup(for: .audible)
      let subGroup = try? await item.asset.loadMediaSelectionGroup(for: .legible)
      let currentAudio = audioGroup.flatMap { item.currentMediaSelection.selectedMediaOption(in: $0) }
      let currentSub = subGroup.flatMap { item.currentMediaSelection.selectedMediaOption(in: $0) }

      var selAudio = -1
      let audioTracks: [VisalisTrackInfo] = (audioGroup?.options ?? []).enumerated().map { idx, opt in
        let isSel = (opt == currentAudio)
        if isSel { selAudio = idx }
        return VisalisTrackInfo(
          id: idx,
          title: opt.displayName,
          language: opt.extendedLanguageTag ?? "",
          codec: "",
          selected: isSel,
          external: false
        )
      }

      var selSub = -1
      let subTracks: [VisalisTrackInfo] = (subGroup?.options ?? []).enumerated().map { idx, opt in
        let isSel = (opt == currentSub)
        if isSel { selSub = idx }
        return VisalisTrackInfo(
          id: idx,
          title: opt.displayName,
          language: opt.extendedLanguageTag ?? "",
          codec: "",
          selected: isSel,
          external: false
        )
      }

      await MainActor.run {
        self.selectedAudioId = selAudio
        self.selectedSubtitleId = selSub
        self.delegate?.backend(
          self,
          didUpdateTracks: audioTracks,
          subtitles: subTracks,
          selectedAudioId: selAudio,
          selectedSubtitleId: selSub
        )
      }
    }
  }

  func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    pipActive = true
  }

  func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    pipActive = false
  }
}
