#!/usr/bin/env bash
# No package manager, project build, network dependency or store submission.
set +x
set -euo pipefail
umask 077
ulimit -c 0
key="${EASY_ASC_PRIVATE_KEY:?}"
unset EASY_ASC_PRIVATE_KEY
ipa="${1:?path to checked IPA}"
number="${2:?build number}"
[[ "$ipa" = /* && "$number" =~ ^[1-9][0-9]{0,8}$ ]]
[[ "${EASY_ASC_KEY_ID:?}" =~ ^[A-Z0-9]{10}$ ]]
[[ "${EASY_ASC_ISSUER_ID:?}" =~ ^[0-9a-fA-F-]{36}$ ]]
[[ "${EASY_CHECKED_SHA256:?}" =~ ^[0-9a-f]{64}$ ]]
checker="$(cd "$(dirname "$0")" && pwd)/asc-internal.mjs"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
cp "$ipa" "$dir/easy.ipa"
cd "$dir"
[[ "$(shasum -a 256 easy.ipa | cut -d ' ' -f1)" = "$EASY_CHECKED_SHA256" ]]
ditto -x -k easy.ipa verify
shopt -s nullglob
apps=(verify/Payload/*.app)
[[ ${#apps[@]} = 1 ]]
app="${apps[0]}"
bash "$(dirname "$checker")/check-ios-scene.sh" "$app"
value() { /usr/libexec/PlistBuddy -c "Print $1" "$app/Info.plist"; }
# App Store Connect 6849739906. Never accept a bundle choice from the caller.
[[ "$(value CFBundleIdentifier)" = com.tuturuuu.partner.easylearningcenter ]]
[[ "$(plutil -extract TFInternalTestingOnly raw -expect bool -o - "$app/Info.plist")" = true ]]
[[ "$(value CFBundleVersion)" = "$number" ]]
[[ "$(value ITSAppUsesNonExemptEncryption)" = false ]]
LC_ALL=C grep -aqF EASY_OFFLINE_FAMILY_V1 "$app/main.jsbundle"
codesign --verify --deep --strict "$app"
codesign -dvv "$app" 2>&1 | grep -x 'TeamIdentifier=8H6TTBD6T8'
mkdir private_keys
printf '%s\n' "$key" > "private_keys/AuthKey_$EASY_ASC_KEY_ID.p8"
unset key
# Xcode 27's upload-package selects the app from the signed bundle. Bind
# that identifier to the exact App Store Connect record before handing it off.
unset NODE_OPTIONS NODE_PATH
node "$checker" "$number" < "private_keys/AuthKey_$EASY_ASC_KEY_ID.p8"
if [ "${3:-}" = --verify-only ]; then
  echo "Checked EASY internal build $number without uploading"
  exit 0
fi
[ "$#" = 2 ] || exit 1
xcrun altool --upload-package "$dir/easy.ipa" --api-key "$EASY_ASC_KEY_ID" --api-issuer "$EASY_ASC_ISSUER_ID"
