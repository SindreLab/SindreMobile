Pod::Spec.new do |s|
  s.name = 'SindreMobilePeripherals'
  s.version = '0.0.0'
  s.summary = 'Optional SindreMobile local device controls'
  s.homepage = 'https://github.com/SindreLab/SindreMobile'
  s.license = { :type => 'Proprietary' }
  s.author = 'SindreLab'
  s.source = { :git => s.homepage + '.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'UIKit'
  # AlarmKit symbols are guarded with canImport/iOS 26 at runtime; Swift autolinks the optional framework.
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
