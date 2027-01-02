# Adds a UI test target to the generated, throwaway Xcode project.
require 'xcodeproj'
require 'fileutils'

project = Xcodeproj::Project.open(ARGV.fetch(0))
apps = project.targets.select { |t| t.product_type == 'com.apple.product-type.application' }
abort 'Expected one app target' unless apps.length == 1
app = apps.first
minimum = app.build_configurations.first.resolve_build_setting('IPHONEOS_DEPLOYMENT_TARGET')
test = project.new_target(:ui_test_bundle, 'AccountCheckTests', :ios, minimum)
test.add_dependency(app)
test.build_configurations.each do |config|
  settings = config.build_settings
  settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
  settings['GENERATE_INFOPLIST_FILE'] = 'YES'
  settings['TEST_TARGET_NAME'] = app.name
  settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.tuturuuu.accountcheck.tests'
  settings['SWIFT_VERSION'] = '5.0'
  settings['TARGETED_DEVICE_FAMILY'] = '1,2'
end
%w[AccountCheckTests.swift HabitsCheckTests.swift].each do |file|
  FileUtils.cp(File.join(__dir__, file), project.path.dirname)
  test.add_file_references([project.main_group.new_file(file)])
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(app, test, launch_target: true)
scheme.test_action.build_configuration = 'Release'
scheme.save_as(project.path, 'AccountCheck', true)
