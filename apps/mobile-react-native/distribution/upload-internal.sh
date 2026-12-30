#!/usr/bin/env bash
# No package install or build in this job. Only verified artifacts are accepted.
set -euo pipefail
umask 077
[[ "$RUNNER_ENVIRONMENT" == github-hosted && "$MOBILE_RN_INTERNAL_ENABLED" == true ]]
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
case "$MOBILE_PLATFORM" in
  android)
    printf '%s' "${MOBILE_RN_PLAY_SERVICE_ACCOUNT:?}" > "$work/play.json"
    unset MOBILE_RN_PLAY_SERVICE_ACCOUNT
    export GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH="$work/play.json"
    export MOBILE_NOTES_DIR="$work"
    echo 'React Native preview. Check navigation, language and appearance with sample data.' > "$work/whatsnew-en-US"
    echo 'Bản xem trước React Native. Kiểm tra điều hướng, ngôn ngữ và giao diện với dữ liệu mẫu.' > "$work/whatsnew-vi"
    ;;
  ios)
    [[ "$APP_STORE_CONNECT_API_KEY_ID" =~ ^[A-Z0-9]{10}$ ]]
    [[ "$APP_STORE_CONNECT_ISSUER_ID" =~ ^[a-fA-F0-9-]{36}$ ]]
    export API_PRIVATE_KEYS_DIR="$work"
    export APP_STORE_CONNECT_PRIVATE_KEY_PATH="$work/AuthKey_$APP_STORE_CONNECT_API_KEY_ID.p8"
    printf '%s\n' "${MOBILE_RN_CONNECT_PRIVATE_KEY:?}" > "$APP_STORE_CONNECT_PRIVATE_KEY_PATH"
    unset MOBILE_RN_CONNECT_PRIVATE_KEY
    export MOBILE_BUILD_NAME="$(node -p 'require("./apps/mobile-react-native/package.json").version')"
    ;;
  *) exit 1 ;;
esac
node scripts/mobile-deployment/react-native-internal.mjs "$1"
