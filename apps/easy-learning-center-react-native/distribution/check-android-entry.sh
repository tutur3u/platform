#!/usr/bin/env bash
# Tell the sample app from the connected app by the JavaScript inside a bundle.
# Usage: check-android-entry.sh <aab> <true|false: sample expected>
#
# The sample app carries its marker and no sign-in service, so it can never get
# the token that a family's data needs. The connected app is the exact opposite.
# A bundle with both or neither is refused.
set -euo pipefail

aab="${1:?aab}"; sample="${2:?true or false}"
fail() { echo "EASY Android check: $1" >&2; exit 1; }
[[ "$sample" =~ ^(true|false)$ ]] || fail "sample must be true or false"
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
[ "$marker" != "$sign_in" ] || fail "the app is neither clearly sample nor connected"
[ "$marker" = "$sample" ] || fail "sample app is '$marker', expected '$sample'"
if [ "$sample" = true ]; then
  echo "Sample data only, no sign-in service. Internal testing only."
fi
