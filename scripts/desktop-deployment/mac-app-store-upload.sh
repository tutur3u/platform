#!/usr/bin/env bash
# Sign/export the built macOS app and upload the .pkg to App Store Connect.
# Run from repo root inside with-apple-bundle.mjs after the build step exits.
set -euo pipefail

mode="${1:?signing mode}"
build_name="${2:?build name}"
build_number="${3:?build number}"
: "${RUNNER_TEMP:?}"

pkg="$RUNNER_TEMP/mac-app-store/Tuturuuu.pkg"
recheck_output="$RUNNER_TEMP/mac-app-store/recheck.out"
mkdir -p "$RUNNER_TEMP/mac-app-store"
rm -f "$recheck_output"

case "$mode" in
  cloud)
    bash scripts/desktop-deployment/mac-app-store-cloud-build.sh export "$pkg"
    ;;
  manual)
    app_path="apps/mobile/build/macos/Build/Products/Release-production/Tuturuuu.app"
    node scripts/desktop-deployment/package-mac-app-store.mjs "$app_path" "$pkg"
    ;;
  *)
    echo "::error::Unknown MAC_SIGNING_MODE: $mode" >&2
    exit 1
    ;;
esac

node scripts/app-version/allocate.mjs --assert-current
GITHUB_OUTPUT="$recheck_output" node scripts/app-version/apple-guard.mjs MAC_OS "$build_name" "$build_number"
if ! grep -qx 'present=true' "$recheck_output" 2>/dev/null; then
  xcrun altool --upload-app \
    --type macos \
    --file "$pkg" \
    --apiKey "$APP_STORE_CONNECT_API_KEY_ID" \
    --apiIssuer "$APP_STORE_CONNECT_ISSUER_ID"
fi
