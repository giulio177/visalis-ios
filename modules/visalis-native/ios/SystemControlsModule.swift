import AVFoundation
import AVKit
import ExpoModulesCore
import MediaPlayer
import UIKit

/// Native AirPlay route picker button (`AVRoutePickerView`).
final class VisalisRoutePickerView: ExpoView {
  private let picker = AVRoutePickerView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    picker.tintColor = .white
    picker.activeTintColor = UIColor.systemBlue
    picker.prioritizesVideoDevices = true
    addSubview(picker)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    picker.frame = bounds
  }
}

public class VisalisRoutePickerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VisalisRoutePicker")

    View(VisalisRoutePickerView.self) {}
  }
}

/// Native screen brightness and system output volume controls for player swipe gestures.
public class VisalisDeviceControlsModule: Module {
  private var hiddenVolumeView: MPVolumeView?

  private func ensureVolumeSlider() -> UISlider? {
    if hiddenVolumeView == nil {
      let vv = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 100, height: 40))
      vv.alpha = 0.01
      if let windowScene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
         let window = windowScene.windows.first {
        window.addSubview(vv)
      }
      hiddenVolumeView = vv
    }
    return hiddenVolumeView?.subviews.compactMap { $0 as? UISlider }.first
  }

  public func definition() -> ModuleDefinition {
    Name("VisalisDeviceControls")

    Function("getBrightness") { () -> Double in
      if Thread.isMainThread {
        return Double(UIScreen.main.brightness)
      }
      return DispatchQueue.main.sync {
        Double(UIScreen.main.brightness)
      }
    }

    Function("setBrightness") { (value: Double) in
      let clamped = max(0.0, min(1.0, value))
      DispatchQueue.main.async {
        UIScreen.main.brightness = CGFloat(clamped)
      }
    }

    Function("getVolume") { () -> Double in
      Double(AVAudioSession.sharedInstance().outputVolume)
    }

    Function("setVolume") { (value: Double) in
      let clamped = Float(max(0.0, min(1.0, value)))
      DispatchQueue.main.async {
        if let slider = self.ensureVolumeSlider() {
          slider.value = clamped
        }
      }
    }
  }
}
