#!/usr/bin/env bash
# Compiles the React Native store app for the upgrade test. The store build
# script and the reviewed public settings are used unchanged; the emulator is
# fenced and gets stand-in services under the names in those settings.
#
#   build-react-native.sh <build number> <output folder>
set -euo pipefail

number="${1:?build number}"; output="${2:?output folder}"
[ "${GITHUB_ACTIONS:-}" = true ] || { echo 'This compiles only on GitHub.' >&2; exit 1; }
cd "$(dirname "$0")/../../apps/mobile-react-native"
source ../../scripts/mobile-upgrade/react-native-settings.sh

export MOBILE_RN_BUILD_DIR="${RUNNER_TEMP:?}/mobile"
bash distribution/build-android.sh compile production "$number"
mkdir -p "$output"
mv "$MOBILE_RN_BUILD_DIR/android-production-$number/unsigned.aab" "$output/react-native.aab"
# Room for the emulator.
rm -rf android
