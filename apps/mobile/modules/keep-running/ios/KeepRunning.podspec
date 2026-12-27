Pod::Spec.new do |s|
  s.name           = 'KeepRunning'
  s.version        = '1.0.0'
  s.summary        = 'Keeps SkySend running during a transfer'
  s.author         = 'SkySend'
  s.homepage       = 'https://skysend.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'BackgroundTasks'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
