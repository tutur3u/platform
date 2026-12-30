#!/usr/bin/env bash
# Compiles the steps that tap through the apps.
#
#   build-tests.sh <output folder>
set -euo pipefail

output="${1:?output folder}"
here="$(cd "$(dirname "$0")" && pwd)"
# CocoaPods installs xcodeproj, sometimes inside its Homebrew gem directory.
if ruby -rxcodeproj -e '' 2> /dev/null; then
  ruby "$here/project.rb" "$output"
else
  GEM_PATH="$(brew --prefix cocoapods)/libexec" "$(brew --prefix ruby)/bin/ruby" "$here/project.rb" "$output"
fi
xcodebuild -quiet -project "$output/UpgradeTests.xcodeproj" -scheme UpgradeTests \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$output/derived" \
  ARCHS=arm64 COMPILER_INDEX_STORE_ENABLE=NO build-for-testing
