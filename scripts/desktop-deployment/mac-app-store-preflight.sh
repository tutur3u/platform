#!/usr/bin/env bash
# Preflight for publish-macos-app-store (run from repo root inside
# with-apple-bundle.mjs --mobile-root apps/mobile).
#
# Checks manual signing readiness (cloud mode needs no vault cert/profile),
# checks whether this build already exists in App Store Connect, and removes
# the unused iOS Firebase plists so only apps/mobile/.env.github remains after
# with-apple-bundle.mjs deletes the ephemeral .p8/.p12/profile directory.
set -euo pipefail

mode="${1:?signing mode}"
build_name="${2:?build name}"
build_number="${3:?build number}"
: "${GITHUB_OUTPUT:?}"

cleanup_ios_plists() {
  rm -f \
    apps/mobile/ios/Runner/GoogleService-Info.plist \
    apps/mobile/ios/Runner/GoogleService-Info-production.plist
}
trap cleanup_ios_plists EXIT

if [ "$mode" = cloud ] || [ "${MAC_APP_STORE_READY:-false}" = true ]; then
  echo "ready=true" >> "$GITHUB_OUTPUT"
else
  echo "ready=false" >> "$GITHUB_OUTPUT"
  # MAC_APP_STORE_ENABLED promises a Mac build, so a missing signing entry
  # fails the job. A skip would look like a delivered tree, and the store gate
  # would then never retry the Mac upload.
  echo "::error title=Mac App Store blocked::MAC_APP_STORE_ENABLED is true, but the deployment bundle has no Mac installer certificate or Mac App Store profile."
  exit 1
fi

node scripts/app-version/apple-guard.mjs MAC_OS "$build_name" "$build_number"
