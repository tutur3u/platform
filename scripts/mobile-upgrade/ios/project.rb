# Makes a project that holds only UpgradeTests.swift. The tests name the app
# they use, so the project needs none of its own.
require 'fileutils'
require 'xcodeproj'

folder = File.expand_path(ARGV.fetch(0))
FileUtils.mkdir_p(folder)
FileUtils.cp(File.join(__dir__, 'UpgradeTests.swift'), folder)
project = Xcodeproj::Project.new(File.join(folder, 'UpgradeTests.xcodeproj'))
test = project.new_target(:ui_test_bundle, 'UpgradeTests', :ios, '16.4')
test.build_configurations.each do |config|
  config.build_settings.merge!(
    'PRODUCT_NAME' => '$(TARGET_NAME)',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.tuturuuu.upgradetests',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'SWIFT_VERSION' => '5.0',
    'CODE_SIGN_IDENTITY' => '-'
  )
end
test.add_file_references([project.main_group.new_file('UpgradeTests.swift')])
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(test)
scheme.add_test_target(test)
scheme.save_as(project.path, 'UpgradeTests', true)
