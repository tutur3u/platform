#!/usr/bin/env bash
# Prepare manual App Store distribution signing for one EASY flavor.
#
# Usage: ios-signing.sh <staging|production>   (run from apps/easy-learning-center)
#
# Needs (from the protected CI environment, never committed):
#   EASY_APPLE_TEAM_ID                    ten-character Apple team id
#   EASY_APPLE_DISTRIBUTION_P12_PATH      Apple Distribution identity (.p12)
#   EASY_APPLE_DISTRIBUTION_P12_PASSWORD  its password (may be empty)
#   EASY_APPLE_PROFILE_PATH               App Store profile for the flavor's bundle id
#   RUNNER_TEMP, GITHUB_ENV
# Writes ios/Flutter/StoreSigning.xcconfig and ios/ExportOptions.plist (both
# git-ignored) and exports EASY_EXPECTED_BUNDLE_ID for verify-ipa.sh.
set -euo pipefail

flavor="${1:?staging or production}"
plist_buddy="${PLIST_BUDDY:-/usr/libexec/PlistBuddy}"
: "${EASY_APPLE_TEAM_ID:?}" "${EASY_APPLE_DISTRIBUTION_P12_PATH:?}" "${EASY_APPLE_PROFILE_PATH:?}"
: "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}"

if ! [[ "$EASY_APPLE_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]; then
  echo "::error title=EASY signing::EASY_APPLE_TEAM_ID is not a ten-character Apple team id."
  exit 1
fi
bundle_id="$(node -e '
  const id = require("./distribution/identity.json");
  const f = id.flavors[process.argv[1]];
  if (!f || process.argv[1] === "development") process.exit(2);
  process.stdout.write(id.baseId + f.suffix);
' "$flavor")" || { echo "::error title=EASY signing::Unknown store flavor: $flavor"; exit 1; }

work="$RUNNER_TEMP/easy-distribution"
mkdir -p "$work"
chmod 700 "$work"

# Validate the profile before anything trusts it.
profile_plist="$work/profile.plist"
security cms -D -i "$EASY_APPLE_PROFILE_PATH" > "$profile_plist"
EASY_APPLE_TEAM_ID="$EASY_APPLE_TEAM_ID" EASY_BUNDLE_ID="$bundle_id" \
  swift distribution/verify-profile.swift "$profile_plist"
profile_uuid="$("$plist_buddy" -c 'Print UUID' "$profile_plist")"

keychain_path="$work/easy-distribution.keychain-db"
keychain_password="$(openssl rand -hex 32)"
echo "::add-mask::$keychain_password"
security create-keychain -p "$keychain_password" "$keychain_path"
security set-keychain-settings -lut 21600 "$keychain_path"
security unlock-keychain -p "$keychain_password" "$keychain_path"
if ! security import "$EASY_APPLE_DISTRIBUTION_P12_PATH" \
  -P "${EASY_APPLE_DISTRIBUTION_P12_PASSWORD:-}" \
  -T /usr/bin/codesign -T /usr/bin/security \
  -t cert -f pkcs12 -k "$keychain_path" >/dev/null 2>&1; then
  echo "::error title=EASY signing import failed::Could not import the distribution identity."
  exit 1
fi
security list-keychains -d user -s "$keychain_path" login.keychain-db
if ! security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain_path" >/dev/null 2>&1; then
  echo "::error title=EASY signing access failed::Could not grant codesign access to the distribution identity."
  exit 1
fi
echo "EASY_SIGNING_KEYCHAIN=$keychain_path" >> "$GITHUB_ENV"

mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
cp "$EASY_APPLE_PROFILE_PATH" "$HOME/Library/MobileDevice/Provisioning Profiles/${profile_uuid}.mobileprovision"
echo "EASY_INSTALLED_PROFILE=$HOME/Library/MobileDevice/Provisioning Profiles/${profile_uuid}.mobileprovision" >> "$GITHUB_ENV"

cat > ios/Flutter/StoreSigning.xcconfig <<XC
CODE_SIGN_STYLE = Manual
DEVELOPMENT_TEAM = ${EASY_APPLE_TEAM_ID}
CODE_SIGN_IDENTITY = Apple Distribution
PROVISIONING_PROFILE_SPECIFIER = ${profile_uuid}
XC

internal_only=false
if [ "$flavor" = staging ]; then internal_only=true; fi
cat > ios/ExportOptions.plist <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>signingStyle</key>
  <string>manual</string>
  <key>teamID</key>
  <string>${EASY_APPLE_TEAM_ID}</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>${bundle_id}</key>
    <string>${profile_uuid}</string>
  </dict>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
  <key>testFlightInternalTestingOnly</key>
  <${internal_only}/>
  <key>uploadSymbols</key>
  <true/>
</dict>
</plist>
PL
plutil -lint ios/ExportOptions.plist >/dev/null
echo "EASY_EXPECTED_BUNDLE_ID=$bundle_id" >> "$GITHUB_ENV"
echo "EASY_TESTFLIGHT_INTERNAL_ONLY=$internal_only" >> "$GITHUB_ENV"
echo "Prepared manual App Store signing for EASY $flavor."
