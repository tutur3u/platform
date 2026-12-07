#!/usr/bin/env bash
# Build and export the Mac App Store package with Xcode cloud signing.
#
# Usage (from repository root):
#   mac-app-store-cloud-build.sh archive <build-name> <build-number>
#   mac-app-store-cloud-build.sh export <output.pkg>
#
# `archive` runs with all App Store Connect / Apple signing variables scrubbed
# from the environment and unsigned manual archive settings, so dependency
# build phases cannot touch the Apple account. Only `export` (invoked inside
# with-apple-bundle.mjs after the archive finishes) holds the API key, bounded
# by signing-guard.mjs before and after.
set -euo pipefail

subcommand="${1:?archive or export}"
shift
archive="$PWD/apps/mobile/build/macos/archive/Runner.xcarchive"

case "$subcommand" in
  archive)
    build_name="${1:?build name}"
    build_number="${2:?build number}"
    rm -rf "$archive"
    (
      cd apps/mobile
      env \
        -u APP_STORE_CONNECT_API_KEY_ID \
        -u APP_STORE_CONNECT_ISSUER_ID \
        -u APP_STORE_CONNECT_PRIVATE_KEY_PATH \
        -u API_PRIVATE_KEYS_DIR \
        -u APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH \
        -u APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD \
        -u APPLE_MAC_INSTALLER_CERTIFICATE_P12_PATH \
        -u APPLE_MAC_INSTALLER_CERTIFICATE_PASSWORD \
        -u APPLE_MAC_APPSTORE_PROVISIONING_PROFILE_PATH \
        -u MOBILE_DEPLOYMENT_CI_TOKEN \
        flutter build macos --config-only --release --flavor production \
        --target lib/main_production.dart \
        --dart-define-from-file=.env.github \
        --dart-define=DESKTOP_STORE_CHANNEL=true \
        "--build-name=${build_name}" "--build-number=${build_number}"
      env \
        -u APP_STORE_CONNECT_API_KEY_ID \
        -u APP_STORE_CONNECT_ISSUER_ID \
        -u APP_STORE_CONNECT_PRIVATE_KEY_PATH \
        -u API_PRIVATE_KEYS_DIR \
        -u APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH \
        -u APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD \
        -u APPLE_MAC_INSTALLER_CERTIFICATE_P12_PATH \
        -u APPLE_MAC_INSTALLER_CERTIFICATE_PASSWORD \
        -u APPLE_MAC_APPSTORE_PROVISIONING_PROFILE_PATH \
        -u MOBILE_DEPLOYMENT_CI_TOKEN \
        xcodebuild \
        -workspace macos/Runner.xcworkspace \
        -scheme production \
        -configuration Release-production \
        -destination generic/platform=macOS \
        -archivePath "$archive" \
        CODE_SIGN_STYLE=Manual \
        CODE_SIGN_IDENTITY=- \
        CODE_SIGNING_REQUIRED=NO \
        CODE_SIGNING_ALLOWED=NO \
        TUTURUUU_RELEASE_ENTITLEMENTS=Runner/AppStore.entitlements \
        RUNTIME_EXCEPTION_ALLOW_JIT=NO \
        COMPILER_INDEX_STORE_ENABLE=NO \
        archive
    )
    archs="$(lipo -archs "$archive/Products/Applications/Tuturuuu.app/Contents/MacOS/Tuturuuu")"
    case "$archs" in
      *arm64*x86_64* | *x86_64*arm64*) ;;
      *)
        echo "::error::Mac App Store build must be universal"
        exit 1
        ;;
    esac
    ;;
  export)
    output="${1:?output package}"
    : "${RUNNER_TEMP:?}" "${APPLE_TEAM_ID:?}"
    state="$RUNNER_TEMP/mac-signing-account.json"
    node scripts/app-store-connect/signing-guard.mjs before "$state"
    status=0
    node scripts/desktop-deployment/export-mac-app-store.mjs "$archive" "$output" || status=$?
    # Audit even a failed export: Xcode can change the account before it fails.
    node scripts/app-store-connect/signing-guard.mjs after "$state" || status=$?
    rm -f "$state"
    exit "$status"
    ;;
  *)
    echo "Unknown subcommand: $subcommand (use archive or export)" >&2
    exit 1
    ;;
esac
