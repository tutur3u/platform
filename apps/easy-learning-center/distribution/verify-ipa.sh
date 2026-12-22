#!/usr/bin/env bash
# Verify an exported EASY IPA before any upload.
# Usage: verify-ipa.sh <ipa> <build-name> <build-number>
# Env: EASY_APPLE_TEAM_ID, EASY_EXPECTED_BUNDLE_ID, EASY_TESTFLIGHT_INTERNAL_ONLY, RUNNER_TEMP
set -euo pipefail
ipa="${1:?ipa}"; build_name="${2:?build name}"; build_number="${3:?build number}"
: "${EASY_APPLE_TEAM_ID:?}" "${EASY_EXPECTED_BUNDLE_ID:?}" "${RUNNER_TEMP:?}"
pb=/usr/libexec/PlistBuddy
dir="$RUNNER_TEMP/easy-distribution/ipa-verification"
rm -rf "$dir"; mkdir -p "$dir"
ditto -x -k "$ipa" "$dir"
shopt -s nullglob
apps=("$dir"/Payload/*.app)
test "${#apps[@]}" -eq 1
app="${apps[0]}"
codesign --verify --deep --strict "$app"
test "$($pb -c 'Print CFBundleIdentifier' "$app/Info.plist")" = "$EASY_EXPECTED_BUNDLE_ID"
test "$($pb -c 'Print CFBundleVersion' "$app/Info.plist")" = "$build_number"
test "$($pb -c 'Print CFBundleShortVersionString' "$app/Info.plist")" = "$build_name"
display="$($pb -c 'Print CFBundleDisplayName' "$app/Info.plist")"
expected_display="$(node -e '
  const id = require("./distribution/identity.json");
  const hit = Object.values(id.flavors).find(f => id.baseId + f.suffix === process.argv[1]);
  if (!hit) process.exit(2);
  process.stdout.write(hit.displayName);
' "$EASY_EXPECTED_BUNDLE_ID")"
test "$display" = "$expected_display"
codesign -d --entitlements :- "$app" > "$dir/entitlements.plist" 2>/dev/null
test "$($pb -c 'Print application-identifier' "$dir/entitlements.plist")" = "$EASY_APPLE_TEAM_ID.$EASY_EXPECTED_BUNDLE_ID"
test "$($pb -c 'Print get-task-allow' "$dir/entitlements.plist")" = false
if [ "${EASY_TESTFLIGHT_INTERNAL_ONLY:-false}" = true ]; then
  test "$($pb -c 'Print DTXcodeBuildDistribution' "$app/Info.plist")" = TFInternalTestingOnly
fi
security cms -D -i "$app/embedded.mobileprovision" > "$dir/profile.plist"
EASY_BUNDLE_ID="$EASY_EXPECTED_BUNDLE_ID" swift distribution/verify-profile.swift "$dir/profile.plist"
echo "Verified EASY IPA $EASY_EXPECTED_BUNDLE_ID $build_name ($build_number)."
