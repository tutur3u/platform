#!/usr/bin/env bash
# Compiles the request check app for the emulator or the simulator. Run it from
# apps/mobile-react-native in a throwaway checkout; it changes generated files.
#
#   build.sh <android|ios> <output folder>
set -euo pipefail
source distribution/common.sh

platform="${1:?android or ios}"; output="${2:?output folder}"
[ "${GITHUB_ACTIONS:-}" = true ] || fail "the request check is built only on GitHub"
refuse_credentials
mkdir -p "$output"
export APP_VARIANT=development CI=1 ENTRY_FILE=index.request-check.tsx

# The store checks must refuse this app, whichever flavor it claims to be.
check_entry() {
  local refused
  grep -aq TUTURUUU_REQUEST_CHECK_V1 "$1" || fail "the app has another entry"
  for flavor in development production; do
    if refused="$(node distribution/check-bundle.js "$1" "$flavor" 2>&1)"; then
      fail "a $flavor store build could contain the request check"
    fi
    grep -q 'contains the request check' <<< "$refused" || fail "the bundle was refused for another reason"
  done
}

case "$platform" in
  android)
    node node_modules/expo/bin/cli prebuild --platform android --no-install
    # The stand-in server has no certificate. Release builds refuse plain http.
    manifest=android/app/src/main/AndroidManifest.xml
    sed -i 's/<application /<application android:usesCleartextTraffic="true" /' "$manifest"
    [ "$(grep -c 'usesCleartextTraffic="true"' "$manifest")" = 1 ] || fail "plain http is not allowed"
    (cd android && ./gradlew --no-daemon :app:bundleRelease -PreactNativeArchitectures=x86_64)
    mv android/app/build/outputs/bundle/release/app-release.aab "$output/app.aab"
    unzip -p "$output/app.aab" base/assets/index.android.bundle > "$output/bundle"
    check_entry "$output/bundle"
    ;;
  ios)
    node node_modules/expo/bin/cli prebuild --platform ios --no-install
    (cd ios && pod install)
    shopt -s nullglob
    workspaces=(ios/*.xcworkspace)
    [ "${#workspaces[@]}" -eq 1 ] || fail "expected one Xcode workspace"
    xcodebuild -workspace "${workspaces[0]}" -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
      -configuration Release -destination 'generic/platform=iOS Simulator' \
      -derivedDataPath "$output/derived" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES \
      CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO build
    apps=("$output"/derived/Build/Products/Release-iphonesimulator/*.app)
    [ "${#apps[@]}" -eq 1 ] || fail "expected one app"
    check_entry "${apps[0]}/main.jsbundle"
    mv "${apps[0]}" "$output/check.app"
    ;;
  *) fail "unknown platform $platform" ;;
esac
