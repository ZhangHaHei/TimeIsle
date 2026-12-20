require 'yaml'
require 'fileutils'

root = 'apps/client/src-tauri/gen/apple'
path = File.join(root, 'project.yml')
project = YAML.load_file(path)
targets = project.fetch('targets')
host = targets.values.find { |t| t['type'] == 'application' && t['platform'] == 'iOS' }
abort 'Missing iOS application' unless host

group = 'com.apple.security.application-groups'
name = 'group.com.zhanghahei.timeisle'
props = (host.fetch('entitlements')['properties'] ||= {})
props[group] = (Array(props[group]) + [name]).uniq
host.fetch('dependencies').reject! { |d| d['target'] == 'Share' }
host['dependencies'] << { 'target' => 'Share', 'embed' => true }

versions = host.fetch('info').fetch('properties').select do |key, _|
  %w[CFBundleShortVersionString CFBundleVersion].include?(key)
end
targets['Share'] = {
  'type' => 'app-extension', 'platform' => 'iOS',
  'sources' => ['Share/ShareController.swift'],
  'settings' => { 'base' => {
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.zhanghahei.timeisle.Share',
    'SWIFT_VERSION' => '5.0', 'SKIP_INSTALL' => 'YES',
    'APPLICATION_EXTENSION_API_ONLY' => 'YES', 'IPHONEOS_DEPLOYMENT_TARGET' => '14.0'
  } },
  'entitlements' => { 'path' => 'Share/Share.entitlements', 'properties' => { group => [name] } },
  'info' => { 'path' => 'Share/Info.plist', 'properties' => versions.merge(
    'CFBundleDisplayName' => '时光屿',
    'NSExtension' => {
      'NSExtensionPointIdentifier' => 'com.apple.share-services',
      'NSExtensionPrincipalClass' => '$(PRODUCT_MODULE_NAME).ShareController',
      'NSExtensionAttributes' => { 'NSExtensionActivationRule' => {
        'NSExtensionActivationSupportsText' => true,
        'NSExtensionActivationSupportsWebURLWithMaxCount' => 1,
        'NSExtensionActivationSupportsImageWithMaxCount' => 1
      } }
    }
  ) }
}
FileUtils.mkdir_p(File.join(root, 'Share'))
FileUtils.cp('mobile/ios/ShareController.swift', File.join(root, 'Share'))
File.write(path, YAML.dump(project))
Dir.chdir(root) { system('xcodegen', 'generate', exception: true) }
