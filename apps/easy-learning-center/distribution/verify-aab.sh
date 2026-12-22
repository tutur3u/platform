#!/usr/bin/env bash
# Verify a signed EASY Android App Bundle before any upload.
# Usage: verify-aab.sh <aab> <flavor>
# Env: EASY_ANDROID_UPLOAD_CERT_SHA256 (expected upload certificate SHA-256,
#      colon-separated hex, non-secret), EASY_BUNDLETOOL_JAR (pinned bundletool).
set -euo pipefail
aab="${1:?aab}"; flavor="${2:?flavor}"
: "${EASY_ANDROID_UPLOAD_CERT_SHA256:?}" "${EASY_BUNDLETOOL_JAR:?}"
test -s "$aab"
expected_id="$(node -e '
  const id = require("./distribution/identity.json");
  const f = id.flavors[process.argv[1]];
  if (!f || process.argv[1] === "development") process.exit(2);
  process.stdout.write(id.baseId + f.suffix);
' "$flavor")"
jarsigner -verify -strict "$aab" >/dev/null
cert_dump="$(keytool -printcert -jarfile "$aab")"
actual_cert="$(awk '/SHA256:/ {print toupper($2); exit}' <<<"$cert_dump")"
expected_cert="$(tr '[:lower:]' '[:upper:]' <<<"$EASY_ANDROID_UPLOAD_CERT_SHA256")"
test -n "$actual_cert"
if [ "$actual_cert" != "$expected_cert" ]; then
  echo "::error title=EASY Android signer::The bundle is not signed by the pinned upload certificate."
  exit 1
fi
# The debug keystore certificate is always CN=Android Debug.
if grep -q 'CN=Android Debug' <<<"$cert_dump"; then
  echo "::error title=EASY Android signer::The bundle is debug-signed."
  exit 1
fi
actual_id="$(java -jar "$EASY_BUNDLETOOL_JAR" dump manifest --bundle "$aab" --xpath /manifest/@package)"
test "$actual_id" = "$expected_id"
echo "Verified EASY Android bundle $expected_id."
