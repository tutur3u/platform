#!/usr/bin/env bash
# Check a signed MOBILE_RN iPhone app before anyone uploads it.
# Usage: verify-ipa.sh <ipa> <development|production> <build number>
# Env: MOBILE_RN_APPLE_TEAM_ID, MOBILE_RN_APPLE_CERTIFICATE (base64, public).
set -euo pipefail

ipa="${1:?ipa}"; flavor="${2:?flavor}"; number="${3:?build number}"
: "${MOBILE_RN_APPLE_TEAM_ID:?}" "${MOBILE_RN_APPLE_CERTIFICATE:?}"
[[ "$flavor" =~ ^(development|production)$ ]] || exit 1
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
fail() { echo "MOBILE_RN iOS check: $1" >&2; exit 1; }
plist() { /usr/libexec/PlistBuddy -c "Print $2" "$1"; }
same() { [ "$2" = "$3" ] || fail "$1 is '$2', expected '$3'"; }

ditto -x -k "$ipa" "$dir"
shopt -s nullglob
apps=("$dir"/Payload/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app"
app="${apps[0]}"

# Name, ID, version and servers, as built in.
configs=("$app"/EXConstants.bundle/app.config)
[ "${#configs[@]}" -eq 1 ] || fail "the app has no embedded configuration"
node distribution/check-embedded-config.js "${configs[0]}" "$flavor" "$number"
node distribution/check-bundle.js "$app/main.jsbundle" "$flavor"
bash distribution/check-ios-scene.sh "$app" || fail "the app does not start through its scene"

id="$(node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor")"
name="$(node -p 'require("./distribution/identity.json").flavors[process.argv[1]].displayName' "$flavor")"
version="$(node -p 'require("./distribution/check-embedded-config.js").expectedVersion(process.argv[1])' "$flavor")"
same "bundle ID" "$(plist "$app/Info.plist" CFBundleIdentifier)" "$id"
same "display name" "$(plist "$app/Info.plist" CFBundleDisplayName)" "$name"
same "version" "$(plist "$app/Info.plist" CFBundleShortVersionString)" "$version"
same "build number" "$(plist "$app/Info.plist" CFBundleVersion)" "$number"
same "encryption answer" "$(plist "$app/Info.plist" ITSAppUsesNonExemptEncryption)" false

# App Store Connect refuses to hand such a build to external testers or review.
same "internal-only distribution" "$(plutil -extract TFInternalTestingOnly raw -expect bool -o - "$app/Info.plist")" true

codesign --verify --deep --strict "$app"
codesign -dvv "$app" 2> "$dir/signature.txt"
grep -q "^Authority=Apple Distribution: " "$dir/signature.txt" || fail "not signed for distribution"
grep -qx "TeamIdentifier=$MOBILE_RN_APPLE_TEAM_ID" "$dir/signature.txt" || fail "signed by another team"
# MOBILE_RN's own certificate, never the one another app of the team uses.
(cd "$dir" && codesign -d --extract-certificates "$app" 2> /dev/null)
/usr/bin/base64 -D <<< "$MOBILE_RN_APPLE_CERTIFICATE" > "$dir/expected.cer"
cmp -s "$dir/codesign0" "$dir/expected.cer" || fail "signed with another certificate"
codesign -d --entitlements - --xml "$app" > "$dir/entitlements.plist" 2>/dev/null
plutil -convert json -o "$dir/entitlements.json" "$dir/entitlements.plist"
security cms -D -i "$app/embedded.mobileprovision" > "$dir/profile.plist"
plutil -extract Entitlements json -o "$dir/granted.json" "$dir/profile.plist"
plutil -extract CFBundleURLTypes json -o "$dir/url-types.json" "$app/Info.plist"
node distribution/check-app-rights.js ios "$flavor" "$dir/entitlements.json" "$dir/granted.json" "$dir/url-types.json" "$MOBILE_RN_APPLE_TEAM_ID" "$app" ||
  fail "the signed app has unexpected rights, URL schemes or nested programs"

# A store profile lists no devices. Development and ad hoc profiles do.
same "profile ID" "$(plist "$dir/profile.plist" Entitlements:application-identifier)" "$MOBILE_RN_APPLE_TEAM_ID.$id"
for key in ProvisionedDevices ProvisionsAllDevices; do
  ! plist "$dir/profile.plist" "$key" > /dev/null 2>&1 || fail "not an App Store profile"
done

echo "Checked $id $version ($number)"
shasum -a 256 "$ipa"
