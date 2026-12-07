Pod::Spec.new do |s|
  s.name           = 'VisalisNative'
  s.version        = '1.0.0'
  s.summary        = 'Background URLSession downloader and MPVKit/AVPlayer hardware video player for Visalis'
  s.description    = s.summary
  s.author         = 'Visalis'
  s.homepage       = 'https://github.com/giulio177/visalis-ios'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: 'https://github.com/giulio177/visalis-ios.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'AVKit', 'MediaPlayer', 'Metal', 'QuartzCore', 'VideoToolbox'

  # Full codec hardware-accelerated libmpv + FFmpeg + VideoToolbox + libass + libdovi + libdav1d.
  if defined?(spm_dependency)
    spm_dependency(
      s,
      url: 'https://github.com/mpvkit/MPVKit.git',
      requirement: { kind: 'upToNextMajorVersion', minimumVersion: '1.0.0' },
      products: ['MPVKit']
    )
  end

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
