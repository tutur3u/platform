#!/usr/bin/env bash
# Check a signed MOBILE_RN Android App Bundle before anyone uploads it.
# Usage: verify-aab.sh <aab> <development|production> <build number>
# Env: MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE (PEM, public) and
#      MOBILE_RN_BUNDLETOOL_JAR (pinned bundletool).
set -euo pipefail

aab="${1:?aab}"; flavor="${2:?flavor}"; number="${3:?build number}"
: "${MOBILE_RN_BUNDLETOOL_JAR:?}"
[[ "$flavor" =~ ^(development|production)$ ]] || exit 1
dir="$(mktemp -d)"
trap 'rm -rf "${dir:?}"' EXIT
fail() { echo "MOBILE_RN Android check: $1" >&2; exit 1; }
same() { [ "$2" = "$3" ] || fail "$1 is '$2', expected '$3'"; }
manifest() { java -jar "$MOBILE_RN_BUNDLETOOL_JAR" dump manifest --bundle "$aab" --xpath "$1"; }

unzip -p "$aab" base/assets/app.config > "$dir/app.config"
node distribution/check-embedded-config.js "$dir/app.config" "$flavor" "$number"
unzip -p "$aab" base/assets/index.android.bundle > "$dir/bundle"
node distribution/check-bundle.js "$dir/bundle" "$flavor"

id="$(node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor")"
same "package" "$(manifest /manifest/@package)" "$id"
version="$(node -p 'require("./distribution/check-embedded-config.js").expectedVersion(process.argv[1])' "$flavor")"
same "version" "$(manifest /manifest/@android:versionName)" "$version"
same "build number" "$(manifest /manifest/@android:versionCode)" "$number"
debuggable="$(manifest /manifest/application/@android:debuggable)"
[ "$debuggable" != true ] || fail "the app can be debugged"
manifest /manifest/application//data/@android:scheme > "$dir/schemes"
node distribution/check-app-rights.js android "$flavor" "$dir/schemes" || fail "the app has unexpected URL schemes"
java -jar "$MOBILE_RN_BUNDLETOOL_JAR" dump manifest --bundle "$aab" --module base > "$dir/manifest.xml"
python3 distribution/check-android-manifest.py "$aab" "$dir/manifest.xml" "$id"

bash distribution/check-aab-signature.sh "$aab"

echo "Checked $id $version ($number)"
shasum -a 256 "$aab"
