Pod::Spec.new do |s|
  s.name = 'SindreLocalHttps'
  s.version = '0.1.0'
  s.summary = 'Foreground LocalSend HTTPS receipt for a selected peer'
  s.homepage = 'https://github.com/SindreLab/SindreMobile'
  s.author = 'SindreLab'
  s.license = 'Proprietary'
  s.source = { :git => 'https://github.com/SindreLab/SindreMobile.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '*.swift'
  s.frameworks = ['Network', 'Security', 'CFNetwork', 'CryptoKit', 'UIKit']
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  # React Native's own SwiftPM adapter. Neither the private key nor another TLS library enters JavaScript.
  spm_dependency(s, url: 'https://github.com/apple/swift-certificates.git',
    requirement: {kind: 'exactVersion', version: '1.23.1'}, products: ['X509'])
end
