#!/usr/bin/env bash
# Build the sandboxed macOS app/archive with zero Apple credentials on disk or
# in the environment (run from repo root after Setup Flutter).
set -euo pipefail

mode="${1:?signing mode}"
build_name="${2:?build name}"
build_number="${3:?build number}"

(
  cd apps/mobile
  flutter config --enable-macos-desktop
  flutter pub get --enforce-lockfile
)
node scripts/desktop-deployment/prepare-macos.mjs
node scripts/mobile-validate-dart-defines.js apps/mobile/.env.github
(
  cd apps/mobile/macos
  env \
    -u APP_STORE_CONNECT_API_KEY_ID \
    -u APP_STORE_CONNECT_ISSUER_ID \
    -u APP_STORE_CONNECT_PRIVATE_KEY_PATH \
    -u API_PRIVATE_KEYS_DIR \
    -u MOBILE_DEPLOYMENT_CI_TOKEN \
    pod install --repo-update
)

case "$mode" in
  cloud)
    bash scripts/desktop-deployment/mac-app-store-cloud-build.sh archive "$build_name" "$build_number"
    ;;
  manual)
    (
      cd apps/mobile
      FLUTTER_XCODE_TUTURUUU_RELEASE_ENTITLEMENTS=Runner/AppStore.entitlements \
        flutter build macos --release --flavor production \
        --target lib/main_production.dart \
        --dart-define-from-file=.env.github \
        --dart-define=DESKTOP_STORE_CHANNEL=true \
        "--build-name=${build_name}" "--build-number=${build_number}"
    )
    app_path="apps/mobile/build/macos/Build/Products/Release-production/Tuturuuu.app"
    archs="$(lipo -archs "$app_path/Contents/MacOS/Tuturuuu")"
    case "$archs" in
      *arm64*x86_64* | *x86_64*arm64*) ;;
      *)
        echo "::error::Mac App Store build must be universal"
        exit 1
        ;;
    esac
    ;;
  *)
    echo "::error::Unknown MAC_SIGNING_MODE: $mode" >&2
    exit 1
    ;;
esac
