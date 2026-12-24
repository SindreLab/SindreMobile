Pod::Spec.new do |s|
  s.name = 'SindreMediaPipe'
  s.version = '0.0.1'
  s.summary = 'Optional local MediaPipe image classification for SindreMobile'
  s.description = s.summary
  s.homepage = 'https://github.com/SindreLab/SindreMobile'
  s.license = { :type => 'Proprietary' }
  s.author = 'SindreLab'
  s.source = { :git => 'https://github.com/SindreLab/SindreMobile.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'MediaPipeTasksVision', '= 1.0.1'
  s.source_files = '*.swift'
  s.resource_bundles = { 'SindreMediaPipeModels' => ['Resources/*.tflite', 'Resources/*.task'] }
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
