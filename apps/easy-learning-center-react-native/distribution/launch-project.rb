# Add a UI test target only to the disposable, generated simulator project.
require 'xcodeproj'
require 'fileutils'

project = Xcodeproj::Project.open(ARGV.fetch(0))
apps = project.targets.select { |t| t.product_type == 'com.apple.product-type.application' }
abort 'Expected one app target' unless apps.length == 1
app = apps.first
test = project.new_target(:ui_test_bundle, 'EASYLaunchTests', :ios, '16.4')
test.add_dependency(app)
test.build_configurations.each do |config|
  settings = config.build_settings
  settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
  settings['GENERATE_INFOPLIST_FILE'] = 'YES'
  settings['TEST_TARGET_NAME'] = app.name
  settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.tuturuuu.easy.launchtests'
  settings['SWIFT_VERSION'] = '5.0'
  settings['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = 'EASY_DEMO' if ENV['EASY_OFFLINE_DEMO'] == 'true'
end
FileUtils.cp(File.join(__dir__, 'EASYLaunchTests.swift'), project.path.dirname)
test.add_file_references([project.main_group.new_file('EASYLaunchTests.swift')])
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(app, test, launch_target: true)
scheme.test_action.build_configuration = 'Release'
scheme.save_as(project.path, 'EASYLaunch', true)
