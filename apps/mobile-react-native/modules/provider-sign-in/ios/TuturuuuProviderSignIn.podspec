Pod::Spec.new do |s|
  s.name = 'TuturuuuProviderSignIn'
  s.version = '1.0.0'
  s.summary = 'Google and Apple sign-in for the Tuturuuu app'
  s.license = { type: 'UNLICENSED' }
  s.author = 'Tuturuuu'
  s.homepage = 'https://tuturuuu.com'
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.source = { git: 'https://github.com/tutur3u/platform.git' }
  s.static_framework = true
  s.source_files = '*.swift'
  s.frameworks = 'AuthenticationServices', 'CryptoKit', 'Security'

  s.dependency 'ExpoModulesCore'
  s.dependency 'GoogleSignIn', '10.1.0'
  # What GoogleSignIn needs, by exact version: the generated project keeps no
  # Podfile.lock. Expo also builds only direct dependencies with the module
  # maps that Swift code needs.
  s.dependency 'AppAuth', '3.0.0'
  s.dependency 'AppCheckCore', '11.3.2'
  s.dependency 'GTMAppAuth', '6.0.0'
  s.dependency 'GTMSessionFetcher/Core', '5.3.1'
  s.dependency 'GoogleUtilities/Environment', '8.1.5'
  s.dependency 'GoogleUtilities/UserDefaults', '8.1.5'
  s.dependency 'PromisesObjC', '2.4.1'
  s.dependency 'PromisesSwift', '2.4.1'
  s.dependency 'RecaptchaInterop', '101.0.0'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
