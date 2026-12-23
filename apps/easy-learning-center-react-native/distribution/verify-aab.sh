#!/usr/bin/env bash
# Check a signed EASY Android App Bundle before anyone uploads it.
# Usage: verify-aab.sh <aab> <staging|production> <build number>
# Env: EASY_ANDROID_UPLOAD_CERT_SHA256 (public, colon-separated),
#      EASY_BUNDLETOOL_JAR (pinned bundletool), and the build's public values.
set -euo pipefail

aab="${1:?aab}"; flavor="${2:?flavor}"; number="${3:?build number}"
: "${EASY_ANDROID_UPLOAD_CERT_SHA256:?}" "${EASY_BUNDLETOOL_JAR:?}"
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
fail() { echo "EASY Android check: $1" >&2; exit 1; }
same() { [ "$2" = "$3" ] || fail "$1 is '$2', expected '$3'"; }
manifest() { java -jar "$EASY_BUNDLETOOL_JAR" dump manifest --bundle "$aab" --xpath "$1"; }

unzip -p "$aab" base/assets/app.config > "$dir/app.config"
node distribution/check-embedded-config.js "$dir/app.config" "$flavor" "$number"

id="$(node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor")"
same "package" "$(manifest /manifest/@package)" "$id"
same "build number" "$(manifest /manifest/@android:versionCode)" "$number"
debuggable="$(manifest /manifest/application/@android:debuggable)"
[ "$debuggable" != true ] || fail "the app can be debugged"

jarsigner -verify "$aab" > "$dir/verified.txt"
grep -qx "jar verified." "$dir/verified.txt" || fail "the bundle is not signed"
keytool -printcert -jarfile "$aab" > "$dir/certificate.txt"
same "upload certificate" \
  "$(awk '/SHA256:/ {print toupper($2); exit}' "$dir/certificate.txt")" \
  "$(tr '[:lower:]' '[:upper:]' <<< "$EASY_ANDROID_UPLOAD_CERT_SHA256")"
! grep -q "CN=Android Debug" "$dir/certificate.txt" || fail "signed with the debug key"

echo "Checked $id ($number)"
shasum -a 256 "$aab"
