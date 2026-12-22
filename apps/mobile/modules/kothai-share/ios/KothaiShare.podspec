Pod::Spec.new do |s|
  s.name           = 'KothaiShare'
  s.version        = '1.0.0'
  s.summary        = 'The share core (outbox, sender, keychain) for the Kothai app'
  s.author         = 'Kothai'
  s.homepage       = 'https://github.com/IbrahimTareq/kothai'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  # Core/ only, not CoreTests/: the tests are `swift test`'s (../Package.swift).
  s.source_files = 'Core/**/*.swift', '*.swift'
end
