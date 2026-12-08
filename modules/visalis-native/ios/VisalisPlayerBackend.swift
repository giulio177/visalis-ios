import Foundation
import UIKit

public struct VisalisTrackInfo {
  public let id: Int
  public let title: String
  public let language: String
  public let codec: String
  public let selected: Bool
  public let external: Bool

  public init(id: Int, title: String, language: String, codec: String, selected: Bool, external: Bool) {
    self.id = id
    self.title = title
    self.language = language
    self.codec = codec
    self.selected = selected
    self.external = external
  }

  public func toDictionary() -> [String: Any] {
    [
      "id": id,
      "title": title,
      "language": language,
      "codec": codec,
      "selected": selected,
      "external": external,
    ]
  }
}

public struct VisalisPlayerStatus {
  public let position: Double
  public let duration: Double
  public let bufferedPosition: Double
  public let isPlaying: Bool
  public let isBuffering: Bool
  public let isPipPossible: Bool
  public let isPipActive: Bool
  public let isHdr: Bool
  public let activeEngine: String

  public init(
    position: Double,
    duration: Double,
    bufferedPosition: Double,
    isPlaying: Bool,
    isBuffering: Bool,
    isPipPossible: Bool,
    isPipActive: Bool,
    isHdr: Bool,
    activeEngine: String
  ) {
    self.position = position
    self.duration = duration
    self.bufferedPosition = bufferedPosition
    self.isPlaying = isPlaying
    self.isBuffering = isBuffering
    self.isPipPossible = isPipPossible
    self.isPipActive = isPipActive
    self.isHdr = isHdr
    self.activeEngine = activeEngine
  }

  public func toDictionary() -> [String: Any] {
    [
      "position": position,
      "duration": duration,
      "bufferedPosition": bufferedPosition,
      "isPlaying": isPlaying,
      "isBuffering": isBuffering,
      "isPipPossible": isPipPossible,
      "isPipActive": isPipActive,
      "isHdr": isHdr,
      "activeEngine": activeEngine,
    ]
  }
}

public protocol VisalisPlayerBackendDelegate: AnyObject {
  func backend(_ backend: VisalisPlayerBackend, didUpdateStatus status: VisalisPlayerStatus)
  func backend(
    _ backend: VisalisPlayerBackend,
    didUpdateTracks audio: [VisalisTrackInfo],
    subtitles: [VisalisTrackInfo],
    selectedAudioId: Int,
    selectedSubtitleId: Int
  )
  func backendDidFinishPlayback(_ backend: VisalisPlayerBackend)
  func backend(_ backend: VisalisPlayerBackend, didFail message: String)
}

public protocol VisalisPlayerBackend: AnyObject {
  var engineName: String { get }
  var delegate: VisalisPlayerBackendDelegate? { get set }

  func attach(to container: UIView)
  func resize(to bounds: CGRect)
  func load(urlString: String, headers: [String: String], startPositionSec: Double, externalSubtitles: [[String: String]])
  func setPaused(_ paused: Bool)
  func setRate(_ rate: Double)
  func seek(to seconds: Double)
  func selectAudioTrack(id: Int)
  func selectSubtitleTrack(id: Int)
  func addExternalSubtitle(urlString: String, title: String, language: String)
  func setAspectMode(_ mode: String)
  func setSubtitleScale(_ scale: Double)
  func setSubtitleDelay(_ seconds: Double)
  func togglePictureInPicture() -> Bool
  func teardown()
}

/// Bridge registry allowing the main app target (which links MPVKit once) to register the MPV backend.
public final class VisalisMPVRegistry {
  public static var makeBackend: (() -> VisalisPlayerBackend)?

  public static func ensureRegistered() {
    if makeBackend != nil { return }
    if let cls = NSClassFromString("VisalisMPVBootstrap") as? NSObject.Type {
      _ = cls.perform(NSSelectorFromString("register"))
    }
  }
}
