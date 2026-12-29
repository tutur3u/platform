#!/usr/bin/env bash
# Check that MOBILE_RN's upload key, and nothing else, signed every file of a bundle.
# Usage: check-aab-signature.sh <aab>
# Env: MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE (PEM, public)
set -euo pipefail

aab="${1:?aab}"
: "${MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE:?}"
fail() { echo "MOBILE_RN Android signature: $1" >&2; exit 1; }
english=(-J-Duser.language=en -J-Duser.country=US)

result="$(jarsigner "${english[@]}" -verify "$aab" 2>&1)" || fail "the check failed"
grep -qx 'jar verified\.' <<< "$result" || fail "the bundle is not signed"
! grep -qi 'unsigned entr' <<< "$result" || fail "the bundle has files added after signing"

fingerprints() { awk '/SHA256:/ {print toupper($2)}' | sort -u; }
signers="$(keytool "${english[@]}" -printcert -jarfile "$aab" | fingerprints)"
expected="$(keytool "${english[@]}" -printcert <<< "$MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE" | fingerprints)"
[[ "$expected" =~ ^([0-9A-F]{2}:){31}[0-9A-F]{2}$ ]] || fail "the expected certificate is not readable"
[ "$signers" = "$expected" ] || fail "signed by ${signers:-nobody}, expected $expected"
echo "Signed by $expected"
