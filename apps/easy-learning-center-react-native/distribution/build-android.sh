#!/usr/bin/env bash
# Build one EASY Android App Bundle for Google Play. Uploads nothing.
#
#   build-android.sh compile <staging|production> <build number>
#   build-android.sh sign    <staging|production> <build number>
#
# Run both from the app folder with EASY_BUILD_DIR set to a private folder and
# the public values listed in README.md. EASY_ANDROID_SAMPLE=true compiles the
# offline entry with made-up data, and EASY_STAFF_SAMPLE=true the connected app
# that can also show it. Both are for internal testing only. `compile` refuses
# credentials, so no package's build code ever runs next to them. `sign` runs no
# package code and must run in its own job, only on a GitHub-hosted runner. It
# takes:
#   EASY_COMPILED_SHA256            SHA-256 of unsigned.aab from the compile job
#   EASY_ANDROID_UPLOAD_KEY         EASY's upload key (PEM, secret)
#   EASY_ANDROID_UPLOAD_CERTIFICATE its certificate (PEM, public)
set -euo pipefail
source distribution/common.sh

step="${1:?compile or sign}"
read_build "${2:-}" "${3:-}"
umask 077
out="${EASY_BUILD_DIR:?a private folder outside the repository}/android-$flavor-$number"
unsigned="$out/unsigned.aab"

compile() {
  local kind
  refuse_credentials
  [ ! -e "$out" ] || fail "$out exists; use a new build number"
  kind="$(app_kind "${EASY_ANDROID_SAMPLE:-false}")"
  # Gradle resolves this against the app folder.
  ENTRY_FILE="$(entry_of "$kind")"
  export ENTRY_FILE
  mkdir -p "$out"
  # app.config.ts leaves every server out of the sample app.
  export EASY_SAMPLE="${EASY_ANDROID_SAMPLE:-false}" EASY_STAFF_SAMPLE="${EASY_STAFF_SAMPLE:-false}"
  export APP_VARIANT="$flavor" EASY_BUILD_NUMBER="$number" CI=1
  bun x --no-install expo prebuild --clean --platform android --no-install
  (cd android && ./gradlew --no-daemon :app:bundleRelease)
  cp android/app/build/outputs/bundle/release/app-release.aab "$unsigned"
  echo "Unsigned bundle: $(sha256 "$unsigned")"
}

work=""
cleanup() { [ -z "$work" ] || rm -rf "$work"; }

sign() {
  local entries kind key="${EASY_ANDROID_UPLOAD_KEY:-}"
  # No program started below inherits the key.
  unset EASY_ANDROID_UPLOAD_KEY
  only_github_hosted
  [ -s "$unsigned" ] || fail "the compiled bundle is missing"
  same_file "$unsigned" "${EASY_COMPILED_SHA256:-}"
  [[ "$key" == "-----BEGIN "*"PRIVATE KEY-----"* ]] || fail "EASY_ANDROID_UPLOAD_KEY is not a key"
  [ -n "${EASY_ANDROID_UPLOAD_CERTIFICATE:-}" ] || fail "EASY_ANDROID_UPLOAD_CERTIFICATE is missing"
  entries="$(unzip -Z1 "$unsigned")"
  ! grep -Eiq '^META-INF/[^/]+\.(SF|RSA|DSA|EC)$' <<< "$entries" || fail "the compiled bundle is already signed"

  work="$(mktemp -d)"
  trap cleanup EXIT
  unzip -p "$unsigned" base/assets/app.config > "$work/app.config"
  # Never signs another app than the one that was asked for.
  kind="$(app_kind "${EASY_ANDROID_SAMPLE:-false}")"
  bash distribution/check-android-entry.sh "$unsigned" "$kind" > /dev/null
  unzip -p "$unsigned" base/assets/index.android.bundle > "$work/bundle"
  node distribution/check-embedded-config.js "$work/app.config" "$flavor" "$number" "$kind" "$work/bundle"

  printf '%s\n' "$key" > "$work/key.pem"
  printf '%s\n' "$EASY_ANDROID_UPLOAD_CERTIFICATE" > "$work/certificate.pem"
  openssl rand -hex 32 > "$work/password"
  openssl pkcs12 -export -name easy-upload -inkey "$work/key.pem" -in "$work/certificate.pem" \
    -passout "file:$work/password" -out "$work/upload.p12" > /dev/null 2>&1 ||
    fail "the upload key does not belong to the certificate"
  jarsigner -keystore "$work/upload.p12" -storetype PKCS12 -storepass:file "$work/password" \
    -sigalg SHA256withRSA -digestalg SHA-256 -signedjar "$out/signed.aab" \
    "$unsigned" easy-upload > "$work/signed.txt" 2>&1 || fail "signing failed"
  bash distribution/check-aab-signature.sh "$out/signed.aab"
  echo "Signed bundle: $(sha256 "$out/signed.aab")"
}

case "$step" in
  compile) compile ;;
  sign) sign ;;
  *) fail "unknown step $step" ;;
esac
