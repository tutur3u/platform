#!/usr/bin/env bash
# Runs only in the credential-free compile job, after the archive is sealed.
set -euo pipefail
source distribution/common.sh
refuse_credentials
read_build "$1" "$2"
export APP_VARIANT="$flavor" EASY_BUILD_NUMBER="$number" CI=1
out="${EASY_BUILD_DIR:?}/ios-$flavor-$number"
shopt -s nullglob
apps=("$out"/EASY.xcarchive/Products/Applications/*.app)
projects=(ios/*.xcodeproj)
workspaces=(ios/*.xcworkspace)
[[ ${#apps[@]} = 1 && ${#projects[@]} = 1 && ${#workspaces[@]} = 1 ]] || fail "expected one generated iOS project and app"
entry="$PWD/index.tsx"
if [[ "${EASY_OFFLINE_DEMO:-false}" = true ]]; then entry="$PWD/internal.tsx"; fi
# CocoaPods installs xcodeproj, sometimes inside its Homebrew gem directory.
if ruby -rxcodeproj -e '' 2>/dev/null; then
  ruby distribution/launch-project.rb "${projects[0]}"
else
  GEM_PATH="$(brew --prefix cocoapods)/libexec" "$(brew --prefix ruby)/bin/ruby" distribution/launch-project.rb "${projects[0]}"
fi
args=(-workspace "${workspaces[0]}" -scheme EASYLaunch -configuration Release -derivedDataPath "$out/launch")
destinations="$(xcodebuild "${args[@]}" -showdestinations)"
device="$(sed -nE '/platform:iOS Simulator,.*OS:27\.[0-9.]+,.*name:iPhone/ s/.*id:([A-Fa-f0-9-]{36}),.*/\1/p' <<<"$destinations" | head -n 1)"
[[ -n "$device" ]] || fail "an iOS 27 iPhone simulator is required"
args+=(-destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO)
xcodebuild "${args[@]}" build-for-testing ENTRY_FILE="$entry"
sim="$out/launch/Build/Products/Release-iphonesimulator/$(basename "${apps[0]}")"
bash distribution/check-ios-scene.sh "$sim"
cmp "${apps[0]}/EXConstants.bundle/app.config" "$sim/EXConstants.bundle/app.config"
cp "${apps[0]}/main.jsbundle" "$sim/main.jsbundle"
codesign --force --sign - "$sim"
cmp "${apps[0]}/main.jsbundle" "$sim/main.jsbundle"
xcodebuild "${args[@]}" test-without-building \
  -collect-test-diagnostics never -test-timeouts-enabled YES \
  -default-test-execution-time-allowance 240 -maximum-test-execution-time-allowance 240 \
  -only-testing:EASYLaunchTests/EASYLaunchTests/testReleaseLaunch | tee "$out/launch.log"
grep -Eq 'Test [Cc]ase .*testReleaseLaunch.* passed' "$out/launch.log" || fail "missing release launch result"
