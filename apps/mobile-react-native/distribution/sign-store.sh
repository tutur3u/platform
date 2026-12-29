#!/usr/bin/env bash
# Sign the store build with the keys of the shared deployment bundle.
#
#   with-apple-bundle.mjs <name> [--platform android] -- \
#     bash distribution/sign-store.sh <android|ios> <build number>
#
# Run from the app folder. The wrapper passes the hydrated bundle to this one
# process and removes its files afterwards. This script turns the stored key
# into the form build-android.sh and build-ios.sh take, and gives them nothing
# else: neither store credentials nor the token that fetches the bundle.
#   MOBILE_RN_APPLE_PROFILE  App Store profile (base64); the bundle's own is unused
#   MOBILE_RN_UPLOAD         true keeps the Play account for the delivery step
set -euo pipefail
source distribution/common.sh

platform="${1:?android or ios}"
read_build production "${2:-}"
umask 077
: "${RUNNER_TEMP:?}" "${MOBILE_RN_BUILD_DIR:?}"
only_github_hosted
unset MOBILE_DEPLOYMENT_CI_TOKEN ACTIONS_ID_TOKEN_REQUEST_TOKEN ACTIONS_ID_TOKEN_REQUEST_URL
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT

case "$platform" in
  android)
    : "${ANDROID_KEYSTORE_PATH:?}" "${ANDROID_KEYSTORE_ALIAS:?}" "${ANDROID_KEYSTORE_PASSWORD:?}"
    : "${ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD:?}" "${GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH:?}"
    [ "${GOOGLE_PLAY_PACKAGE_NAME:-}" = "$(app_id)" ] || fail "the bundle belongs to another app"
    [ "${GOOGLE_PLAY_TRACK:-}" = internal ] || fail "the bundle names another Play track"
    # The bundle can be fetched once per run attempt, so a later delivery step
    # needs its account file from here. The job removes it in every outcome.
    if [ "${MOBILE_RN_UPLOAD:-false}" = true ]; then
      mkdir -p "$RUNNER_TEMP/mobile-rn-delivery"
      cp "$GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH" "$RUNNER_TEMP/mobile-rn-delivery/play.json"
    fi
    rm -f "$GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH"
    MOBILE_RN_TRANSFER_PASSWORD="$(openssl rand -hex 32)"
    export MOBILE_RN_TRANSFER_PASSWORD
    keytool -importkeystore -noprompt \
      -srckeystore "$ANDROID_KEYSTORE_PATH" -srcalias "$ANDROID_KEYSTORE_ALIAS" \
      -srcstorepass:env ANDROID_KEYSTORE_PASSWORD -srckeypass:env ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD \
      -destkeystore "$work/upload.p12" -deststoretype PKCS12 -destalias mobile-upload \
      -deststorepass:env MOBILE_RN_TRANSFER_PASSWORD -destkeypass:env MOBILE_RN_TRANSFER_PASSWORD \
      > /dev/null 2>&1 || fail "the upload key could not be read"
    key="$(openssl pkcs12 -in "$work/upload.p12" -nocerts -nodes -passin env:MOBILE_RN_TRANSFER_PASSWORD 2> /dev/null |
      openssl pkey 2> /dev/null)" || fail "the upload key could not be read"
    certificate="$(openssl pkcs12 -in "$work/upload.p12" -nokeys -clcerts -passin env:MOBILE_RN_TRANSFER_PASSWORD 2> /dev/null |
      openssl x509 2> /dev/null)" || fail "the upload certificate could not be read"
    fingerprint="$(openssl x509 -outform DER <<< "$certificate" | shasum -a 256 | cut -d ' ' -f 1)"
    [[ "$fingerprint" =~ ^[0-9a-f]{64}$ ]] || fail "the upload certificate could not be read"
    # Checked as soon as identity.json names the certificate Play registered.
    pinned="$(identity androidUploadCertificateSha256)"
    [ -z "$pinned" ] || [ "$fingerprint" = "$pinned" ] || fail "the upload certificate is not the reviewed one"
    unset MOBILE_RN_TRANSFER_PASSWORD "${!ANDROID_KEYSTORE_@}" "${!GOOGLE_PLAY_@}"
    MOBILE_RN_ANDROID_UPLOAD_KEY="$key" MOBILE_RN_ANDROID_UPLOAD_CERTIFICATE="$certificate" \
      bash distribution/build-android.sh sign production "$number"
    # Public, for the check that runs without the key.
    printf '%s\n' "$certificate" > "$MOBILE_RN_BUILD_DIR/upload-certificate.pem"
    printf '%s\n' "$fingerprint" > "$MOBILE_RN_BUILD_DIR/certificate.sha256"
    ;;
  ios)
    : "${APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH:?}" "${APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD:?}"
    : "${APPLE_TEAM_ID:?}"
    [ -n "${MOBILE_RN_APPLE_PROFILE:-}" ] || fail "MOBILE_RN_APPLE_PROFILE is missing"
    [ "${APPLE_BUNDLE_ID:-}" = "$(app_id)" ] || fail "the bundle belongs to another app"
    # Signing needs no access to App Store Connect.
    [ -z "${APP_STORE_CONNECT_PRIVATE_KEY_PATH:-}" ] || rm -f "$APP_STORE_CONNECT_PRIVATE_KEY_PATH"
    unset "${!APP_STORE_CONNECT_@}" API_PRIVATE_KEYS_DIR
    # Apple's own openssl reads the older format Keychain Access exports.
    p12() {
      /usr/bin/openssl pkcs12 -in "$APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH" \
        -passin env:APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD "$@" 2> /dev/null
    }
    key="$(p12 -nocerts -nodes | /usr/bin/openssl pkey 2> /dev/null)" || fail "the signing key could not be read"
    p12 -nokeys -clcerts | /usr/bin/openssl x509 -outform DER -out "$work/certificate.cer" 2> /dev/null ||
      fail "the signing certificate could not be read"
    certificate="$(/usr/bin/base64 -i "$work/certificate.cer" | tr -d '\n')"
    team="$APPLE_TEAM_ID"
    unset "${!APPLE_@}"
    MOBILE_RN_APPLE_DISTRIBUTION_KEY="$key" MOBILE_RN_APPLE_CERTIFICATE="$certificate" \
      MOBILE_RN_APPLE_TEAM_ID="$team" bash distribution/build-ios.sh sign production "$number"
    mkdir -p "$MOBILE_RN_BUILD_DIR"
    sha256 "$work/certificate.cer" > "$MOBILE_RN_BUILD_DIR/certificate.sha256"
    ;;
  *) fail "unknown platform $platform" ;;
esac
