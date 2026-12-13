require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name = 'StubPhotoLocations'
  s.version = package['version']
  s.summary = package['description']
  s.license = 'UNLICENSED'
  s.homepage = 'https://github.com/anthonygelder/stub'
  s.author = 'Stub'
  s.source = { :git => 'https://github.com/anthonygelder/stub.git', :tag => s.version.to_s }
  s.source_files = 'ios/Sources/**/*.swift'
  s.ios.deployment_target = '15.0'
  s.frameworks = 'Photos', 'PhotosUI', 'CoreLocation'
  s.dependency 'Capacitor'
  s.swift_version = '5.9'
end
