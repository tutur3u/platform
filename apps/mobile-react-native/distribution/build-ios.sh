#!/usr/bin/env bash
# Build one MOBILE_RN iPhone app for App Store Connect. Uploads nothing.
#
#   build-ios.sh compile <development> <build number>
#   build-ios.sh sign    <development> <build number>
#
# Run both from the app folder with MOBILE_RN_BUILD_DIR set to a private folder and
# the public values listed in README.md. `compile` refuses credentials, so no
# package's build code ever runs next to them. `sign` runs no package code and
# must run in its own job, only on a GitHub-hosted runner. It takes:
#   MOBILE_RN_COMPILED_SHA256        SHA-256 of unsigned.tar.gz from the compile job
#   MOBILE_RN_APPLE_DISTRIBUTION_KEY MOBILE_RN's own signing key (PEM, secret)
#   MOBILE_RN_APPLE_CERTIFICATE      its Apple Distribution certificate (base64, public)
#   MOBILE_RN_APPLE_PROFILE          MOBILE_RN's App Store profile (base64, public)
#   MOBILE_RN_APPLE_TEAM_ID          the team ID (public)
#
set -euo pipefail
source distribution/common.sh

step="${1:?compile or sign}"
read_build "${2:-}" "${3:-}"
umask 077
out="${MOBILE_RN_BUILD_DIR:?a private folder outside the repository}/ios-$flavor-$number"
compiled="$out/unsigned.tar.gz"

compile() {
  local workspaces
  refuse_credentials
  [ ! -e "$out" ] || fail "$out exists; use a new build number"
  mkdir -p "$out"
  export APP_VARIANT="$flavor" MOBILE_BUILD_NUMBER="$number" CI=1
  node node_modules/expo/bin/cli prebuild --platform ios --no-install
  (cd ios && pod install)
  shopt -s nullglob
  workspaces=(ios/*.xcworkspace)
  [ "${#workspaces[@]}" -eq 1 ] || fail "expected one Xcode workspace"
  xcodebuild archive \
    -workspace "${workspaces[0]}" \
    -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
    -configuration Release \
    -destination generic/platform=iOS \
    -archivePath "$out/MOBILE_RN.xcarchive" \
    CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO
  COPYFILE_DISABLE=1 tar -czf "$compiled" -C "$out" MOBILE_RN.xcarchive
  echo "Unsigned archive: $(sha256 "$compiled")"
}

# Unpacks plain files and folders of the archive only, so nothing in it can
# reach a file outside $1.
unpack() {
  local names kinds
  names="$(tar -tzf "$compiled")"
  kinds="$(tar -tvzf "$compiled" | cut -c 1 | sort -u | tr -d '\n')"
  [[ "$kinds" =~ ^[d-]+$ ]] || fail "the archive contains links or special files"
  ! grep -Evq '^MOBILE_RN\.xcarchive(/|$)' <<< "$names" || fail "the archive contains other files"
  ! grep -Eq '(^|/)\.\.(/|$)' <<< "$names" || fail "the archive points outside its folder"
  tar -xzf "$compiled" -C "$1"
}

# Used by the trap, so they outlive the function that sets them.
work=""; keychain=""; installed=""
cleanup() {
  [ -z "$keychain" ] || security delete-keychain "$keychain" > /dev/null 2>&1 || true
  [ -z "$installed" ] || rm -f "$installed"
  [ -z "$work" ] || rm -rf "$work"
}

# Reads the command from standard input, so the password never shows in a process list.
keychain_command() { printf '%s\n' "$1" | security -i; }

sign() {
  local id profile uuid password options ipas key="${MOBILE_RN_APPLE_DISTRIBUTION_KEY:-}"
  # No program started below inherits the key.
  unset MOBILE_RN_APPLE_DISTRIBUTION_KEY
  only_github_hosted
  [ -s "$compiled" ] || fail "the compiled archive is missing"
  same_file "$compiled" "${MOBILE_RN_COMPILED_SHA256:-}"
  [[ "$key" == "-----BEGIN "*"PRIVATE KEY-----"* ]] || fail "MOBILE_RN_APPLE_DISTRIBUTION_KEY is not a key"
  [[ "${MOBILE_RN_APPLE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || fail "MOBILE_RN_APPLE_TEAM_ID is not an Apple team ID"
  [ -n "${MOBILE_RN_APPLE_CERTIFICATE:-}" ] || fail "MOBILE_RN_APPLE_CERTIFICATE is missing"
  [ -n "${MOBILE_RN_APPLE_PROFILE:-}" ] || fail "MOBILE_RN_APPLE_PROFILE is missing"

  work="$(mktemp -d)"
  trap cleanup EXIT
  unpack "$work"
  id="$(app_id)"
  /usr/bin/base64 -D <<< "$MOBILE_RN_APPLE_CERTIFICATE" > "$work/certificate.cer"
  /usr/bin/base64 -D <<< "$MOBILE_RN_APPLE_PROFILE" > "$work/mobile.mobileprovision"
  profile="$work/profile.plist"
  security cms -D -i "$work/mobile.mobileprovision" > "$profile"
  [ "$(/usr/libexec/PlistBuddy -c 'Print Entitlements:application-identifier' "$profile")" = "$MOBILE_RN_APPLE_TEAM_ID.$id" ] ||
    fail "the profile belongs to another app"
  # The profile accepts MOBILE_RN's certificate only, never one of another app.
  plutil -extract DeveloperCertificates.0 raw -o - "$profile" | /usr/bin/base64 -D > "$work/allowed.cer"
  cmp -s "$work/allowed.cer" "$work/certificate.cer" || fail "the profile belongs to another certificate"
  ! plutil -extract DeveloperCertificates.1 raw -o /dev/null "$profile" > /dev/null 2>&1 ||
    fail "the profile accepts more than one certificate"
  uuid="$(/usr/libexec/PlistBuddy -c 'Print UUID' "$profile")"
  [[ "$uuid" =~ ^[0-9A-Fa-f-]{36}$ ]] || fail "the profile has no valid UUID"

  # Everything `security` prints stays out of the public log.
  keychain="$work/signing.keychain-db"
  password="$(/usr/bin/openssl rand -hex 32)"
  echo "::add-mask::$password"
  printf '%s\n' "$key" > "$work/key.pem"
  printf '%s\n' "$password" > "$work/password"
  # Apple's own openssl writes the older format that `security` can import.
  {
    /usr/bin/openssl x509 -inform DER -in "$work/certificate.cer" -out "$work/certificate.pem" &&
      /usr/bin/openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/certificate.pem" \
        -passout "file:$work/password" -out "$work/mobile.p12"
  } > /dev/null 2>&1 || fail "the signing key does not belong to the certificate"
  {
    keychain_command "create-keychain -p $password \"$keychain\"" &&
      security set-keychain-settings -lut 3600 "$keychain" &&
      keychain_command "unlock-keychain -p $password \"$keychain\"" &&
      keychain_command "import \"$work/mobile.p12\" -P $password -T /usr/bin/codesign -T /usr/bin/security -f pkcs12 -k \"$keychain\"" &&
      keychain_command "set-key-partition-list -S apple-tool:,apple: -s -k $password \"$keychain\"" &&
      security list-keychains -d user -s "$keychain" login.keychain-db
  } > /dev/null 2>&1 || fail "could not open the signing certificate"
  rm -f "$work/key.pem" "$work/mobile.p12" "$work/password"
  mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
  installed="$HOME/Library/MobileDevice/Provisioning Profiles/$uuid.mobileprovision"
  [ ! -e "$installed" ] || { installed=""; fail "profile already present"; }
  cp "$work/mobile.mobileprovision" "$installed"

  options="$work/ExportOptions.plist"
  plutil -create xml1 "$options"
  plutil -insert method -string app-store-connect "$options"
  plutil -insert destination -string export "$options"
  plutil -insert signingStyle -string manual "$options"
  plutil -insert signingCertificate -string "Apple Distribution" "$options"
  plutil -insert teamID -string "$MOBILE_RN_APPLE_TEAM_ID" "$options"
  plutil -insert provisioningProfiles -json "{\"$id\":\"$uuid\"}" "$options"
  plutil -insert manageAppVersionAndBuildNumber -bool false "$options"
  plutil -insert testFlightInternalTestingOnly -bool true "$options"
  plutil -insert uploadSymbols -bool true "$options"
  if ! xcodebuild -exportArchive -archivePath "$work/MOBILE_RN.xcarchive" -exportPath "$work/export" \
    -exportOptionsPlist "$options" > "$work/export.log" 2>&1; then
    grep '^error: ' "$work/export.log" >&2 || true
    fail "signing failed"
  fi
  shopt -s nullglob
  ipas=("$work"/export/*.ipa)
  [ "${#ipas[@]}" -eq 1 ] || fail "expected one signed app"
  cp "${ipas[0]}" "$out/signed.ipa"
  bash distribution/verify-ipa.sh "$out/signed.ipa" "$flavor" "$number"
}

case "$step" in
  compile) compile ;;
  sign) sign ;;
  *) fail "unknown step $step" ;;
esac
