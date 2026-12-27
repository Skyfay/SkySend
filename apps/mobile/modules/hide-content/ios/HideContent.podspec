Pod::Spec.new do |s|
  s.name           = 'HideContent'
  s.version        = '1.0.0'
  s.summary        = 'Hides the content of SkySend in the app switcher'
  s.author         = 'SkySend'
  s.homepage       = 'https://skysend.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
