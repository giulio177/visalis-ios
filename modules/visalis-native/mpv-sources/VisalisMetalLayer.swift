import QuartzCore
import UIKit

/// CAMetalLayer subclass tailored for MoltenVK / libmpv on iOS:
/// 1. Guards against MoltenVK transiently setting drawableSize to 1x1 (flicker / stuck size).
/// 2. Ensures HDR EDR mode flag updates happen safely on the main thread.
final class VisalisMetalLayer: CAMetalLayer {
  override var drawableSize: CGSize {
    get { super.drawableSize }
    set {
      if Int(newValue.width) > 1 && Int(newValue.height) > 1 {
        super.drawableSize = newValue
      }
    }
  }

  override var wantsExtendedDynamicRangeContent: Bool {
    get { super.wantsExtendedDynamicRangeContent }
    set {
      if Thread.isMainThread {
        super.wantsExtendedDynamicRangeContent = newValue
      } else {
        DispatchQueue.main.sync {
          super.wantsExtendedDynamicRangeContent = newValue
        }
      }
    }
  }
}
