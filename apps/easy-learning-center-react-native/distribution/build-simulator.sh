#!/usr/bin/env bash
# Runs only in the credential-free compile job, in parallel with the device archive.
set -euo pipefail
source distribution/common.sh
refuse_credentials
read_build "$1" "$2"
kind="$(app_kind "${EASY_OFFLINE_DEMO:-false}")"
export EASY_SAMPLE="${EASY_OFFLINE_DEMO:-false}" EASY_STAFF_SAMPLE="${EASY_STAFF_SAMPLE:-false}"
export APP_VARIANT="$flavor" EASY_BUILD_NUMBER="$number" CI=1
out="${EASY_BUILD_DIR:?}/ios-$flavor-$number"
shopt -s nullglob
mkdir -p "$out"
bun x --no-install expo prebuild --clean --platform ios --no-install
(cd ios && pod install)
projects=(ios/*.xcodeproj)
workspaces=(ios/*.xcworkspace)
[[ ${#projects[@]} = 1 && ${#workspaces[@]} = 1 ]] || fail "expected one generated iOS project and app"
entry="$PWD/$(entry_of "$kind")"
# CocoaPods installs xcodeproj, sometimes inside its Homebrew gem directory.
if ruby -rxcodeproj -e '' 2>/dev/null; then
  ruby distribution/launch-project.rb "${projects[0]}"
else
  GEM_PATH="$(brew --prefix cocoapods)/libexec" "$(brew --prefix ruby)/bin/ruby" distribution/launch-project.rb "${projects[0]}"
fi
args=(-workspace "${workspaces[0]}" -scheme EASYLaunch -configuration Release -derivedDataPath "$out/launch")
xcodebuild "${args[@]}" -destination 'generic/platform=iOS Simulator' build-for-testing \
  ENTRY_FILE="$entry" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES COMPILER_INDEX_STORE_ENABLE=NO \
  COMPILATION_CACHE_ENABLE_CACHING=YES COMPILATION_CACHE_CAS_PATH="$HOME/Library/Caches/EASY-Xcode"
cd "$out/launch/Build/Products"
tests=(*.xctestrun)
apps=(Release-iphonesimulator/*.app)
[[ ${#tests[@]} = 1 && ${#apps[@]} = 2 ]] || fail "missing simulator products"
COPYFILE_DISABLE=1 tar -czf "$out/simulator.tar.gz" "${tests[0]}" "${apps[@]}"
