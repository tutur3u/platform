#!/usr/bin/env bash
# Check a signed EASY Android App Bundle before anyone uploads it.
# Usage: verify-aab.sh <aab> <staging|production> <build number>
# Env: EASY_ANDROID_UPLOAD_CERTIFICATE (PEM, public) and
#      EASY_BUNDLETOOL_JAR (pinned bundletool).
#      EASY_ANDROID_SAMPLE=true expects the offline app with made-up data,
#      EASY_STAFF_SAMPLE=true the connected app that can also show it.
set -euo pipefail
source distribution/common.sh

aab="${1:?aab}"; flavor="${2:?flavor}"; number="${3:?build number}"
: "${EASY_BUNDLETOOL_JAR:?}"
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
fail() { echo "EASY Android check: $1" >&2; exit 1; }
same() { [ "$2" = "$3" ] || fail "$1 is '$2', expected '$3'"; }
manifest() { java -jar "$EASY_BUNDLETOOL_JAR" dump manifest --bundle "$aab" --xpath "$1"; }
kind="$(app_kind "${EASY_ANDROID_SAMPLE:-false}")"

unzip -p "$aab" base/assets/app.config > "$dir/app.config"
unzip -p "$aab" base/assets/index.android.bundle > "$dir/bundle"
node distribution/check-embedded-config.js "$dir/app.config" "$flavor" "$number" \
  "$kind" "$dir/bundle"

id="$(node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor")"
same "package" "$(manifest /manifest/@package)" "$id"
same "build number" "$(manifest /manifest/@android:versionCode)" "$number"
debuggable="$(manifest /manifest/application/@android:debuggable)"
[ "$debuggable" != true ] || fail "the app can be debugged"

bash distribution/check-android-entry.sh "$aab" "$kind" > /dev/null
bash distribution/check-aab-signature.sh "$aab"

echo "Checked $id ($number)"
[ "$kind" = connected ] || echo "The $kind app. Internal testing only."
shasum -a 256 "$aab"
