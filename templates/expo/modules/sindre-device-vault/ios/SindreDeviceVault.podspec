Pod::Spec.new do |s|
  s.name = 'SindreDeviceVault'
  s.version = '0.1.0'
  s.summary = 'App-owned file protection with a device-bound key'
  s.homepage = 'https://github.com/SindreLab/SindreMobile'
  s.author = 'SindreLab'
  s.license = 'Proprietary'
  s.source = { :git => 'https://github.com/SindreLab/SindreMobile.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '*.swift'
  s.frameworks = ['Security', 'CryptoKit']
  s.dependency 'ExpoModulesCore'
end
