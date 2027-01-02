#!/usr/bin/env bash
# No package manager, project build, network dependency or store submission.
# Usage: upload-internal.sh <checked IPA> <build number> <sample|staff> [--verify-only]
set +x
set -euo pipefail
# Every check names its problem.
fail() { echo "EASY upload: $1" >&2; exit 1; }
umask 077
ulimit -c 0
key="${EASY_ASC_PRIVATE_KEY:?}"
unset EASY_ASC_PRIVATE_KEY
ipa="${1:?path to checked IPA}"
number="${2:?build number}"
kind="${3:?expected app}"
[[ "$ipa" = /* && "$number" =~ ^[1-9][0-9]{0,8}$ ]] || fail "needs a full path and a build number"
# The app for parents never goes this way.
[[ "$kind" =~ ^(sample|staff)$ ]] || fail "expect sample or staff"
[[ "${EASY_ASC_KEY_ID:?}" =~ ^[A-Z0-9]{10}$ ]] || fail "the key ID is malformed"
[[ "${EASY_ASC_ISSUER_ID:?}" =~ ^[0-9a-fA-F-]{36}$ ]] || fail "the issuer ID is malformed"
[[ "${EASY_CHECKED_SHA256:?}" =~ ^[0-9a-f]{64}$ ]] || fail "the checked SHA-256 is missing"
unset NODE_OPTIONS NODE_PATH
distribution="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
cp "$ipa" "$dir/easy.ipa"
cd "$dir"
[[ "$(shasum -a 256 easy.ipa | cut -d ' ' -f1)" = "$EASY_CHECKED_SHA256" ]] ||
  fail "this is not the file that was checked"
ditto -x -k easy.ipa verify
shopt -s nullglob
apps=(verify/Payload/*.app)
[[ ${#apps[@]} = 1 ]] || fail "expected one app"
app="${apps[0]}"
bash "$distribution/check-ios-scene.sh" "$app"
value() { plutil -extract "$1" raw -o - "$app/Info.plist"; }
# App Store Connect 6849739906. Never accept a bundle choice from the caller.
[[ "$(value CFBundleIdentifier)" = com.tuturuuu.partner.easylearningcenter ]] ||
  fail "this is another app"
[[ "$(plutil -extract TFInternalTestingOnly raw -expect bool -o - "$app/Info.plist")" = true ]] ||
  fail "the file is not limited to internal testing"
[[ "$(value CFBundleVersion)" = "$number" ]] || fail "this is another build number"
[[ "$(value ITSAppUsesNonExemptEncryption)" = false ]] || fail "the encryption answer differs"
# The file itself has to be the expected app: the sample family, the sign-in and
# the staff setting are there, or are not.
node "$distribution/check-embedded-config.js" "$app/EXConstants.bundle/app.config" production "$number" "$kind" "$app/main.jsbundle"
codesign --verify --deep --strict "$app"
codesign -dvv "$app" 2>&1 | grep -x 'TeamIdentifier=8H6TTBD6T8'
mkdir private_keys
printf '%s\n' "$key" > "private_keys/AuthKey_$EASY_ASC_KEY_ID.p8"
unset key
# Xcode 27's upload-package selects the app from the signed bundle. Bind
# that identifier to the exact App Store Connect record before handing it off.
node "$distribution/asc-internal.mjs" "$number" < "private_keys/AuthKey_$EASY_ASC_KEY_ID.p8"
if [ "${4:-}" = --verify-only ]; then
  echo "Checked EASY internal build $number without uploading"
  exit 0
fi
[ "$#" = 3 ] || exit 1
xcrun altool --upload-package "$dir/easy.ipa" --api-key "$EASY_ASC_KEY_ID" --api-issuer "$EASY_ASC_ISSUER_ID"
