#!/usr/bin/env bash
# Run on a validation host from the React Native workspace.
set -euo pipefail
source distribution/common.sh
flavor=development
choose_entry
export CI=1 APP_VARIANT="$flavor"
case "${1:-}" in
  android)
    node node_modules/expo/bin/cli prebuild --platform android --no-install
    (cd android && ./gradlew --no-daemon :app:assembleDebug)
    ;;
  ios)
    node node_modules/expo/bin/cli prebuild --platform ios --no-install
    (cd ios && pod install)
    shopt -s nullglob
    workspaces=(ios/*.xcworkspace)
    [[ ${#workspaces[@]} == 1 ]]
    out="$(mktemp -d)"
    trap 'rm -rf "$out"' EXIT
    xcodebuild -workspace "${workspaces[0]}" -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
      -configuration Release -destination 'generic/platform=iOS Simulator' \
      -derivedDataPath "$out" CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO build
    apps=("$out"/Build/Products/Release-iphonesimulator/*.app)
    [[ ${#apps[@]} == 1 ]]
    node distribution/check-bundle.js "${apps[0]}/main.jsbundle" "$flavor"
    test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "${apps[0]}/Info.plist")" = com.tuturuuu.app.mobile.dev
    ditto -c -k --keepParent "${apps[0]}" "${RUNNER_TEMP:-$PWD}/ios-dev-app.zip"
    ;;
  *) echo "Expected android or ios" >&2; exit 1 ;;
esac
