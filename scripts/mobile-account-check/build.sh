#!/usr/bin/env bash
# Compiles the app with its normal entry for the emulator or the simulator,
# pointed to the stand-in server. Run it from apps/mobile-react-native in a
# throwaway checkout; it changes source and generated files.
#
#   build.sh <android|ios> <output folder>
set -euo pipefail
source distribution/common.sh

platform="${1:?android or ios}"; output="${2:?output folder}"
here="../../scripts/mobile-account-check"
[ "${GITHUB_ACTIONS:-}" = true ] || fail "the account check is built only on GitHub"
refuse_credentials
mkdir -p "$output"
node "$here/point-to-stand-in.mjs"
server=http://localhost:8787
export APP_VARIANT=development CI=1
export NEXT_PUBLIC_SUPABASE_URL="$server" API_BASE_URL="$server" TASKS_BASE_URL="$server" FINANCE_BASE_URL="$server" CALENDAR_BASE_URL="$server" TURNSTILE_BASE_URL="$server"
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=stand-in TURNSTILE_SITE_KEY=stand-in
# The package's own entry, index.tsx.
unset ENTRY_FILE

# $1 is the app's configuration, $2 its bundle.
check_app() {
  grep -aq /api/v1/auth/password-login "$2" || fail "the app has another entry"
  if grep -aq TUTURUUU_REQUEST_CHECK_V1 "$2" || grep -aq TUTURUUU_SAMPLE_PREVIEW_V1 "$2"; then
    fail "the app has another entry"
  fi
  # The store checks must refuse this app, whichever flavor it claims to be.
  for flavor in development production; do
    if MOBILE_BUILD_NAME=0.1.0 node distribution/check-embedded-config.js "$1" "$flavor" 1 > /dev/null 2>&1; then
      fail "a $flavor store build could talk to the stand-in"
    fi
  done
}

case "$platform" in
  android)
    node node_modules/expo/bin/cli prebuild --platform android --no-install
    manifest=android/app/src/main/AndroidManifest.xml
    sed -i 's/<application /<application android:usesCleartextTraffic="true" /' "$manifest"
    [ "$(grep -c 'usesCleartextTraffic="true"' "$manifest")" = 1 ] || fail "plain http is not allowed"
    (cd android && ./gradlew --no-daemon :app:bundleRelease -PreactNativeArchitectures=x86_64)
    mv android/app/build/outputs/bundle/release/app-release.aab "$output/app.aab"
    unzip -p "$output/app.aab" base/assets/app.config > "$output/app.config"
    unzip -p "$output/app.aab" base/assets/index.android.bundle > "$output/bundle"
    check_app "$output/app.config" "$output/bundle"
    ;;
  ios)
    node node_modules/expo/bin/cli prebuild --platform ios --no-install
    (cd ios && pod install)
    shopt -s nullglob
    workspaces=(ios/*.xcworkspace); projects=(ios/*.xcodeproj)
    [[ ${#workspaces[@]} = 1 && ${#projects[@]} = 1 ]] || fail "expected one Xcode project"
    # CocoaPods installs xcodeproj, sometimes inside its Homebrew folder.
    if ruby -rxcodeproj -e '' 2> /dev/null; then
      ruby "$here/add-ui-test.rb" "${projects[0]}"
    else
      GEM_PATH="$(brew --prefix cocoapods)/libexec" "$(brew --prefix ruby)/bin/ruby" "$here/add-ui-test.rb" "${projects[0]}"
    fi
    # Signed to run locally: without a signature the simulator's keychain
    # refuses the app, and it could not keep its session.
    xcodebuild -workspace "${workspaces[0]}" -scheme AccountCheck -configuration Release \
      -destination 'generic/platform=iOS Simulator' -derivedDataPath "$output/derived" \
      ARCHS=arm64 ONLY_ACTIVE_ARCH=YES COMPILER_INDEX_STORE_ENABLE=NO build-for-testing
    apps=("$output"/derived/Build/Products/Release-iphonesimulator/*.app)
    found=0
    for app in "${apps[@]}"; do
      [[ "$app" == *-Runner.app ]] && continue
      check_app "$app/EXConstants.bundle/app.config" "$app/main.jsbundle"
      found=$((found + 1))
    done
    [ "$found" = 1 ] || fail "expected one app"
    ;;
  *) fail "unknown platform $platform" ;;
esac
