#!/usr/bin/env bash
# Turns an app bundle into APKs for the running emulator, signed with a key
# that exists only for this run. The same key signs every app under test, so
# this says nothing about the store signature.
#
#   make-installable.sh <bundle.aab> <output folder>
set -euo pipefail

bundle="${1:?bundle}"; output="${2:?output folder}"
work="${RUNNER_TEMP:?}/mobile-upgrade"
jar="$work/bundletool.jar"
store="$work/throwaway.p12"
mkdir -p "$work" "$output"

if [ ! -f "$jar" ]; then
  curl -fsSL --retry 3 --max-time 120 -o "$jar.part" \
    https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar
  echo "a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29  $jar.part" | sha256sum --check
  mv "$jar.part" "$jar"
fi
if [ ! -f "$store" ]; then
  (umask 077 && openssl rand -hex 24 > "$work/password")
  keytool -genkeypair -keystore "$store" -storetype PKCS12 -storepass:file "$work/password" \
    -alias throwaway -keyalg RSA -keysize 2048 -validity 2 -dname 'CN=Mobile upgrade test'
fi

java -jar "$jar" build-apks --bundle "$bundle" --output "$output/app.apks" --overwrite \
  --connected-device --adb "$(command -v adb)" \
  --ks "$store" --ks-pass "file:$work/password" --ks-key-alias throwaway --key-pass "file:$work/password"
unzip -q -o -j "$output/app.apks" 'splits/*.apk' -d "$output"
rm "$output/app.apks"
ls -l "$output"
