#!/usr/bin/env bash
# Tell the three apps apart by the JavaScript inside a bundle.
# Usage: check-android-entry.sh <aab> <sample|staff|connected: expected>
#
# The sample app carries its marker and no sign-in service, so it can never get
# the token that a family's data needs. The connected app is the exact opposite.
# Only the staff app has both. A bundle with neither is refused.
set -euo pipefail

aab="${1:?aab}"; expected="${2:?expected app}"
fail() { echo "EASY Android check: $1" >&2; exit 1; }
[[ "$expected" =~ ^(sample|staff|connected)$ ]] || fail "expect sample, staff or connected"
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
bundle="$dir/index.android.bundle"
unzip -p "$aab" base/assets/index.android.bundle > "$bundle" || fail "missing JavaScript bundle"
[ -s "$bundle" ] || fail "missing JavaScript bundle"

has() {
  local status=0
  LC_ALL=C grep -aqF -- "$1" "$bundle" || status=$?
  case "$status" in
    0) echo true ;;
    1) echo false ;;
    *) fail "cannot read the JavaScript bundle" ;;
  esac
}
marker="$(has EASY_OFFLINE_FAMILY_V1)"
sign_in="$(has /api/v1/auth/password-login)"
case "$marker/$sign_in" in
  true/false) found=sample ;;
  true/true) found=staff ;;
  false/true) found=connected ;;
  *) fail "the app has neither sample data nor a sign-in" ;;
esac
[ "$found" = "$expected" ] ||
  fail "this is the $found app, expected the $expected app"
echo "$found"
