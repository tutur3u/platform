#!/usr/bin/env bash
# Check a signed EASY iPhone app before anyone uploads it.
# Usage: verify-ipa.sh <ipa> <staging|production> <build number>
# Env: EASY_APPLE_TEAM_ID, EASY_APPLE_CERTIFICATE (base64, public), and
#      EASY_TESTFLIGHT_INTERNAL_ONLY=false for a build outside testers may get.
#      EASY_OFFLINE_DEMO=true expects the offline app with made-up data,
#      EASY_STAFF_SAMPLE=true the connected app that can also show it.
set -euo pipefail
source distribution/common.sh

ipa="${1:?ipa}"; flavor="${2:?flavor}"; number="${3:?build number}"
: "${EASY_APPLE_TEAM_ID:?}" "${EASY_APPLE_CERTIFICATE:?}"
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
fail() { echo "EASY iOS check: $1" >&2; exit 1; }
plist() { /usr/libexec/PlistBuddy -c "Print $2" "$1"; }
same() { [ "$2" = "$3" ] || fail "$1 is '$2', expected '$3'"; }
kind="$(app_kind "${EASY_OFFLINE_DEMO:-false}")"

ditto -x -k "$ipa" "$dir"
shopt -s nullglob
apps=("$dir"/Payload/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app"
app="${apps[0]}"
bash distribution/check-ios-scene.sh "$app"

# Name, ID, version and servers, as built in.
configs=("$app"/EXConstants.bundle/app.config)
[ "${#configs[@]}" -eq 1 ] || fail "the app has no embedded configuration"
node distribution/check-embedded-config.js "${configs[0]}" "$flavor" "$number" \
  "$kind" "$app/main.jsbundle"

id="$(node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor")"
name="$(node -p 'require("./distribution/identity.json").flavors[process.argv[1]].displayName' "$flavor")"
version="$(node -p 'require("./package.json").version')"
same "bundle ID" "$(plist "$app/Info.plist" CFBundleIdentifier)" "$id"
same "display name" "$(plist "$app/Info.plist" CFBundleDisplayName)" "$name"
same "version" "$(plist "$app/Info.plist" CFBundleShortVersionString)" "$version"
same "build number" "$(plist "$app/Info.plist" CFBundleVersion)" "$number"
same "encryption answer" "$(plist "$app/Info.plist" ITSAppUsesNonExemptEncryption)" false

if [ "${EASY_TESTFLIGHT_INTERNAL_ONLY:-true}" != false ]; then
  same "internal-only distribution" "$(plutil -extract TFInternalTestingOnly raw -expect bool -o - "$app/Info.plist")" true
fi

bundle="$app/main.jsbundle"
[ -s "$bundle" ] || fail "missing JavaScript bundle"
if [[ $# = 4 ]]; then
  [[ "$4" =~ ^[0-9a-f]{64}$ ]] || fail "missing launch digest"
  same "tested JavaScript" "$(shasum -a 256 "$bundle" | cut -d ' ' -f 1)" "$4"
fi
# check-embedded-config.js has compared the code with the expected app.
if LC_ALL=C grep -aqF EASY_OFFLINE_FAMILY_V1 "$bundle"; then
  [ "${EASY_TESTFLIGHT_INTERNAL_ONLY:-true}" = true ] || fail "sample data in a store build"
else
  [ "$?" = 1 ] || fail "cannot read the JavaScript bundle"
fi

codesign --verify --deep --strict "$app"
codesign -dvv "$app" 2> "$dir/signature.txt"
grep -q "^Authority=Apple Distribution: " "$dir/signature.txt" || fail "not signed for distribution"
grep -qx "TeamIdentifier=$EASY_APPLE_TEAM_ID" "$dir/signature.txt" || fail "signed by another team"
# EASY's own certificate, never the one another app of the team uses.
(cd "$dir" && codesign -d --extract-certificates "$app" 2> /dev/null)
/usr/bin/base64 -D <<< "$EASY_APPLE_CERTIFICATE" > "$dir/expected.cer"
cmp -s "$dir/codesign0" "$dir/expected.cer" || fail "signed with another certificate"
codesign -d --entitlements - --xml "$app" > "$dir/entitlements.plist" 2>/dev/null
same "signed ID" "$(plist "$dir/entitlements.plist" application-identifier)" "$EASY_APPLE_TEAM_ID.$id"
same "debugging" "$(plist "$dir/entitlements.plist" get-task-allow)" false
# Alerts are off or for the store, exactly as the build was configured.
push="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).extra.pushEnabled === true ? "production" : "none"' "${configs[0]}")"
same "push capability" "$(plist "$dir/entitlements.plist" aps-environment 2> /dev/null || echo none)" "$push"

# A store profile lists no devices. Development and ad hoc profiles do.
security cms -D -i "$app/embedded.mobileprovision" > "$dir/profile.plist"
same "profile ID" "$(plist "$dir/profile.plist" Entitlements:application-identifier)" "$EASY_APPLE_TEAM_ID.$id"
for key in ProvisionedDevices ProvisionsAllDevices; do
  ! plist "$dir/profile.plist" "$key" > /dev/null 2>&1 || fail "not an App Store profile"
done

echo "Checked $id $version ($number)"
[ "$kind" = connected ] || echo "The $kind app. Internal testing only."
shasum -a 256 "$ipa"
