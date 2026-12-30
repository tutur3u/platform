#!/usr/bin/env bash
# Build one MOBILE_RN Android App Bundle for Google Play. Uploads nothing.
#
#   build-android.sh compile <development|production> <build number>
#   build-android.sh sign    <development|production> <build number>
#
# Run both from the app folder with MOBILE_RN_BUILD_DIR set to a private folder and
# the public values listed in README.md. A production build also takes
# MOBILE_BUILD_NAME, the store version. `compile` refuses credentials, so no
# package's build code ever runs next to them. `sign` runs no package code and
# must run in its own job, only on a GitHub-hosted runner. It takes:
#   MOBILE_RN_COMPILED_SHA256            SHA-256 of unsigned.aab from the compile job
#   MOBILE_RN_ANDROID_UPLOAD_KEY         MOBILE_RN's upload key (PEM, secret)
#   MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE its certificate (PEM, public)
set -euo pipefail
source distribution/common.sh

step="${1:?compile or sign}"
read_build "${2:-}" "${3:-}"
umask 077
out="${MOBILE_RN_BUILD_DIR:?a private folder outside the repository}/android-$flavor-$number"
unsigned="$out/unsigned.aab"

compile() {
  refuse_credentials
  [ ! -e "$out" ] || fail "$out exists; use a new build number"
  node distribution/check-embedded-config.js --environment "$flavor"
  choose_entry
  mkdir -p "$out"
  export APP_VARIANT="$flavor" MOBILE_BUILD_NUMBER="$number" CI=1
  node node_modules/expo/bin/cli prebuild --platform android --no-install
  (cd android && ./gradlew --no-daemon :app:bundleRelease)
  cp android/app/build/outputs/bundle/release/app-release.aab "$unsigned"
  check_contents
  echo "Unsigned bundle: $(sha256 "$unsigned")"
}

# Reads the app's own files; opens no key.
check_contents() {
  local dir
  dir="$(mktemp -d)"
  unzip -p "$unsigned" base/assets/app.config > "$dir/app.config"
  unzip -p "$unsigned" base/assets/index.android.bundle > "$dir/bundle"
  node distribution/check-embedded-config.js "$dir/app.config" "$flavor" "$number"
  node distribution/check-bundle.js "$dir/bundle" "$flavor"
  rm -rf "$dir"
}

work=""
cleanup() { [ -z "$work" ] || rm -rf "$work"; }

sign() {
  local entries key="${MOBILE_RN_ANDROID_UPLOAD_KEY:-}"
  # No program started below inherits the key.
  unset MOBILE_RN_ANDROID_UPLOAD_KEY
  only_github_hosted
  [ -s "$unsigned" ] || fail "the compiled bundle is missing"
  same_file "$unsigned" "${MOBILE_RN_COMPILED_SHA256:-}"
  [[ "$key" == "-----BEGIN "*"PRIVATE KEY-----"* ]] || fail "MOBILE_RN_ANDROID_UPLOAD_KEY is not a key"
  [ -n "${MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE:-}" ] || fail "MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE is missing"
  entries="$(unzip -Z1 "$unsigned")"
  ! grep -Eiq '^META-INF/[^/]+\.(SF|RSA|DSA|EC)$' <<< "$entries" || fail "the compiled bundle is already signed"

  work="$(mktemp -d)"
  trap cleanup EXIT
  check_contents

  printf '%s\n' "$key" > "$work/key.pem"
  printf '%s\n' "$MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE" > "$work/certificate.pem"
  openssl rand -hex 32 > "$work/password"
  openssl pkcs12 -export -name mobile-upload -inkey "$work/key.pem" -in "$work/certificate.pem" \
    -passout "file:$work/password" -out "$work/upload.p12" > /dev/null 2>&1 ||
    fail "the upload key does not belong to the certificate"
  jarsigner -keystore "$work/upload.p12" -storetype PKCS12 -storepass:file "$work/password" \
    -sigalg SHA256withRSA -digestalg SHA-256 -signedjar "$out/signed.aab" \
    "$unsigned" mobile-upload > "$work/signed.txt" 2>&1 || fail "signing failed"
  bash distribution/check-aab-signature.sh "$out/signed.aab"
  echo "Signed bundle: $(sha256 "$out/signed.aab")"
}

case "$step" in
  compile) compile ;;
  sign) sign ;;
  *) fail "unknown step $step" ;;
esac
