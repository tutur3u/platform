#!/usr/bin/env bash
# Compiles the React Native store app for the simulator, with its store
# identity and reviewed public settings.
#
#   build-react-native.sh <build number> <output .app>
set -euo pipefail

number="${1:?build number}"; output="${2:?output app}"
[ "${GITHUB_ACTIONS:-}" = true ] || { echo 'This compiles only on GitHub.' >&2; exit 1; }
cd "$(dirname "$0")/../../../apps/mobile-react-native"
source distribution/common.sh
source ../../scripts/mobile-upgrade/react-native-settings.sh
read_build production "$number"
refuse_credentials
choose_entry
export APP_VARIANT=production MOBILE_BUILD_NUMBER="$number" CI=1
node distribution/check-embedded-config.js --environment production
node node_modules/expo/bin/cli prebuild --platform ios --no-install
(cd ios && pod install)
shopt -s nullglob
workspaces=(ios/*.xcworkspace)
[ "${#workspaces[@]}" -eq 1 ] || fail "expected one Xcode workspace"
products="${RUNNER_TEMP:?}/react-native-ios"
# Both apps are signed to run locally under the same team name, so that the
# simulator gives them the same keychain access group, as the store does.
xcodebuild -quiet -workspace "${workspaces[0]}" -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
  -configuration Release -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$products" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES \
  CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM="$(identity appleTeamId)" COMPILER_INDEX_STORE_ENABLE=NO build
apps=("$products"/Build/Products/Release-iphonesimulator/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app"
node distribution/check-bundle.js "${apps[0]}/main.jsbundle" production
mkdir -p "$(dirname "$output")"
mv "${apps[0]}" "$output"
rm -rf "$products"
