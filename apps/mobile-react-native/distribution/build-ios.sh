#!/usr/bin/env bash
# Build one MOBILE_RN iPhone app for App Store Connect. Uploads nothing.
#
#   build-ios.sh compile <development|production> <build number>
#   build-ios.sh sign    <development|production> <build number>
#
# Run both from the app folder with MOBILE_RN_BUILD_DIR set to a private folder and
# the public values listed in README.md. A production build also takes
# MOBILE_BUILD_NAME, the store version. `compile` refuses credentials, so no
# package's build code ever runs next to them. `sign` runs no package code and
# must run in its own job, only on a GitHub-hosted runner. It takes:
#   MOBILE_RN_COMPILED_SHA256        SHA-256 of unsigned.tar.gz from the compile job
#   MOBILE_RN_APPLE_DISTRIBUTION_KEY MOBILE_RN's own signing key (PEM, secret)
#   MOBILE_RN_APPLE_CERTIFICATE      its Apple Distribution certificate (base64, public)
#   MOBILE_RN_APPLE_PROFILE          MOBILE_RN's App Store profile (base64, public)
#   MOBILE_RN_APPLE_TEAM_ID          the team ID (public)
# identity.json pins the team and certificate of the production flavor.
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
  node distribution/check-embedded-config.js --environment "$flavor"
  choose_entry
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
  check_contents "$out/MOBILE_RN.xcarchive"
  COPYFILE_DISABLE=1 tar -czf "$compiled" -C "$out" MOBILE_RN.xcarchive
  echo "Unsigned archive: $(sha256 "$compiled")"
}

# Reads the app's own files inside the archive $1; opens no key.
check_contents() {
  local apps
  shopt -s nullglob
  apps=("$1"/Products/Applications/*.app)
  [ "${#apps[@]}" -eq 1 ] || fail "expected one app in the archive"
  node distribution/check-embedded-config.js "${apps[0]}/EXConstants.bundle/app.config" "$flavor" "$number"
  node distribution/check-bundle.js "${apps[0]}/main.jsbundle" "$flavor"
  bash distribution/check-ios-scene.sh "${apps[0]}" || fail "the app does not start through its scene"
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
  local id profile uuid password options ipas pinned fingerprint profiles key="${MOBILE_RN_APPLE_DISTRIBUTION_KEY:-}"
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
  check_contents "$work/MOBILE_RN.xcarchive"
  id="$(app_id)"
  /usr/bin/base64 -D <<< "$MOBILE_RN_APPLE_CERTIFICATE" > "$work/certificate.cer"
  /usr/bin/base64 -D <<< "$MOBILE_RN_APPLE_PROFILE" > "$work/mobile.mobileprovision"
  profile="$work/profile.plist"
  security cms -D -i "$work/mobile.mobileprovision" > "$profile" 2> /dev/null || fail "the profile is not readable"
  pinned="$(identity appleTeamId)"
  [ -z "$pinned" ] || [ "$pinned" = "$MOBILE_RN_APPLE_TEAM_ID" ] || fail "the key belongs to another team"
  pinned="$(identity appleCertificateSha256)"
  [ "$flavor" != production ] || [ -n "$pinned" ] || fail "no reviewed signing certificate"
  [ -z "$pinned" ] || [ "$(sha256 "$work/certificate.cer")" = "$pinned" ] ||
    fail "the signing certificate is not the reviewed one"
  # App Store type, right app and team, not expired.
  APPLE_TEAM_ID="$MOBILE_RN_APPLE_TEAM_ID" APPLE_BUNDLE_ID="$id" APPLE_PROFILE_KIND=react-native \
    swift ../../scripts/mobile-deployment/verify-profile.swift "$profile" || fail "the profile cannot be used"
  [ "$(/usr/libexec/PlistBuddy -c 'Print Entitlements:application-identifier' "$profile")" = "$MOBILE_RN_APPLE_TEAM_ID.$id" ] ||
    fail "the profile belongs to another app"
  # The profile accepts MOBILE_RN's certificate only, never one of another app.
  plutil -extract DeveloperCertificates.0 raw -o - "$profile" | /usr/bin/base64 -D > "$work/allowed.cer"
  cmp -s "$work/allowed.cer" "$work/certificate.cer" || fail "the profile belongs to another certificate"
  ! plutil -extract DeveloperCertificates.1 raw -o /dev/null "$profile" > /dev/null 2>&1 ||
    fail "the profile accepts more than one certificate"
  bash distribution/claim-rights.sh "$work/MOBILE_RN.xcarchive" "$flavor" "$MOBILE_RN_APPLE_TEAM_ID" "$profile" ||
    fail "the app's rights could not be claimed from the profile"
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
  # Xcode finds identities only through the search list. The fingerprint picks
  # this certificate even when the runner holds another one of the same name.
  fingerprint="$(shasum -a 1 "$work/certificate.cer" | cut -d ' ' -f 1 | tr '[:lower:]' '[:upper:]')"
  security find-identity -v -p codesigning | grep -F "$fingerprint" > /dev/null ||
    fail "the signing identity is not visible to Xcode"
  rm -f "$work/key.pem" "$work/mobile.p12" "$work/password"
  profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
  mkdir -p "$profiles"
  installed="$profiles/$uuid.mobileprovision"
  [ ! -e "$installed" ] || { installed=""; fail "profile already present"; }
  cp "$work/mobile.mobileprovision" "$installed"

  options="$work/ExportOptions.plist"
  plutil -create xml1 "$options"
  plutil -insert method -string app-store-connect "$options"
  plutil -insert destination -string export "$options"
  plutil -insert signingStyle -string manual "$options"
  plutil -insert signingCertificate -string "$fingerprint" "$options"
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
