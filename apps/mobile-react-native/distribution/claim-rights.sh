#!/usr/bin/env bash
# Put the reviewed rights on the app inside an archive compiled without signing.
# Usage: claim-rights.sh <xcarchive> <development|production> <team ID> <decoded profile>
#
# Xcode's export signs again with the real certificate and keeps only rights the
# app already claims. The signature made here has no certificate and proves
# nothing; verify-ipa.sh checks the final one. The rights come from
# check-app-rights.js, never from the compiled archive.
set -euo pipefail

archive="${1:?archive}"; flavor="${2:?flavor}"; team="${3:?team ID}"; profile="${4:?profile}"
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
shopt -s nullglob
apps=("$archive"/Products/Applications/*.app)
[ "${#apps[@]}" -eq 1 ] || { echo "expected one app in the archive" >&2; exit 1; }

plutil -extract Entitlements json -o "$dir/granted.json" "$profile"
node distribution/check-app-rights.js claim "$flavor" "$team" "$dir/granted.json" > "$dir/rights.json"
# The test app claims nothing beyond what Xcode adds itself.
[ -s "$dir/rights.json" ] || exit 0
plutil -convert xml1 -o "$dir/rights.plist" "$dir/rights.json"

# The app can be signed only after everything inside it.
for part in "${apps[0]}"/Frameworks/*.framework "${apps[0]}"/Frameworks/*.dylib; do
  codesign --force --sign - "$part"
done
codesign --force --sign - --entitlements "$dir/rights.plist" "${apps[0]}"
