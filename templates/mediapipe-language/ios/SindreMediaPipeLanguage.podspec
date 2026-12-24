Pod::Spec.new do |s|
  s.name = 'SindreMediaPipeLanguage'
  s.version = '0.0.1'
  s.summary = 'Optional on-device text and audio tasks for SindreMobile'
  s.homepage = 'https://github.com/SindreLab/SindreMobile'
  s.license = { :type => 'Proprietary' }
  s.author = 'SindreLab'
  s.source = { :git => 'https://github.com/SindreLab/SindreMobile.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'MediaPipeTasksText', '= 1.0.0'
  s.dependency 'MediaPipeTasksAudio', '= 1.0.0'
  s.source_files = '*.swift'
  s.resource_bundles = { 'SindreMobileLanguageModels' => ['Resources/*.tflite'] }
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
