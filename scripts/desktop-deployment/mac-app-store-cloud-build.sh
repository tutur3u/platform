#!/usr/bin/env bash
# Build the Mac App Store package with Xcode cloud signing.
#
# Usage: mac-app-store-cloud-build.sh <build-name> <build-number> <output.pkg>
#        (run from the repository root)
#
# The archive is manually ad-hoc signed and gets no App Store Connect
# credentials, so dependency build phases cannot touch the Apple account, and
# Xcode's -exportArchive (automatic signing on a manually signed archive) will
# create only the Mac App Store profile and cloud distribution certificates
# without registering devices or modifying App IDs. The signing guard also
# records the account before and after the export and fails the job if anything
# outside the Mac App Store profile and distribution certificates changed.
set -euo pipefail

build_name="${1:?build name}"
build_number="${2:?build number}"
output="${3:?output package}"
: "${RUNNER_TEMP:?}" "${APPLE_TEAM_ID:?}"

archive="$PWD/apps/mobile/build/macos/archive/Runner.xcarchive"
state="$RUNNER_TEMP/mac-signing-account.json"
rm -rf "$archive"

(
  cd apps/mobile
  flutter build macos --config-only --release --flavor production \
    --target lib/main_production.dart \
    --dart-define-from-file=.env.github \
    --dart-define=DESKTOP_STORE_CHANNEL=true \
    "--build-name=${build_name}" "--build-number=${build_number}"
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

node scripts/app-store-connect/signing-guard.mjs before "$state"
status=0
node scripts/desktop-deployment/export-mac-app-store.mjs "$archive" "$output" || status=$?
# Audit even a failed export: Xcode can change the account before it fails.
node scripts/app-store-connect/signing-guard.mjs after "$state" || status=$?
rm -f "$state"
exit "$status"
