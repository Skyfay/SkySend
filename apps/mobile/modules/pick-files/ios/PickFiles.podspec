Pod::Spec.new do |s|
  s.name           = 'PickFiles'
  s.version        = '1.0.0'
  s.summary        = 'Picks photos, files and folders for SkySend'
  s.author         = 'SkySend'
  s.homepage       = 'https://skysend.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PhotosUI', 'UniformTypeIdentifiers'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
