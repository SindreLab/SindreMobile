Pod::Spec.new do |s|
  s.name = 'SindreLocalSpeech'
  s.version = '0.0.1'
  s.summary = 'Optional on-device speech recognition and buffered speech synthesis'
  s.homepage = 'https://github.com/SindreLab/SindreMobile'
  s.license = { :type => 'Proprietary' }
  s.author = 'SindreLab'
  s.source = { :git => 'https://github.com/SindreLab/SindreMobile.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFAudio'
  s.source_files = '*.swift'
end
