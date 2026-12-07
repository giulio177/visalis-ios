import Foundation
import UIKit

struct VisalisTrackInfo {
  let id: Int
  let title: String
  let language: String
  let codec: String
  let selected: Bool
  let external: Bool

  func toDictionary() -> [String: Any] {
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

struct VisalisPlayerStatus {
  let position: Double
  let duration: Double
  let bufferedPosition: Double
  let isPlaying: Bool
  let isBuffering: Bool
  let isPipPossible: Bool
  let isPipActive: Bool
  let isHdr: Bool
  let activeEngine: String

  func toDictionary() -> [String: Any] {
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

protocol VisalisPlayerBackendDelegate: AnyObject {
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

protocol VisalisPlayerBackend: AnyObject {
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
