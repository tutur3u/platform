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
setting() { jq -er ".flavors.production.$1" distribution/identity.json; }

MOBILE_BUILD_NAME=0.27.900
NEXT_PUBLIC_SUPABASE_URL="$(setting publicConfig.supabaseUrl)"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(setting publicConfig.supabasePublishableKey)"
API_BASE_URL="$(setting publicConfig.apiBaseUrl)"
TURNSTILE_SITE_KEY="$(setting publicConfig.turnstileSiteKey)"
TURNSTILE_BASE_URL="$(setting publicConfig.turnstileBaseUrl)"
TASKS_BASE_URL="$(setting optionalPublicConfig.tasksBaseUrl)"
export MOBILE_BUILD_NAME NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
export API_BASE_URL TURNSTILE_SITE_KEY TURNSTILE_BASE_URL TASKS_BASE_URL

export MOBILE_RN_BUILD_DIR="${RUNNER_TEMP:?}/mobile"
bash distribution/build-android.sh compile production "$number"
mkdir -p "$output"
mv "$MOBILE_RN_BUILD_DIR/android-production-$number/unsigned.aab" "$output/react-native.aab"
# Room for the emulator.
rm -rf android
