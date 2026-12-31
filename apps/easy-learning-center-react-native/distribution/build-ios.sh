#!/usr/bin/env bash
# Build one EASY iPhone app for App Store Connect. Uploads nothing.
#
#   build-ios.sh compile <staging|production> <build number>
#   build-ios.sh sign    <staging|production> <build number>
#
# Run both from the app folder with EASY_BUILD_DIR set to a private folder and
# the public values listed in README.md. EASY_OFFLINE_DEMO=true compiles the
# offline entry with made-up data, and EASY_STAFF_SAMPLE=true the connected app
# that can also show it. Both go to internal testers only. `compile` refuses
# credentials, so no package's build code ever runs next to them. `sign` runs no
# package code and must run in its own job, only on a GitHub-hosted runner. It
# takes:
#   EASY_COMPILED_SHA256        SHA-256 of unsigned.tar.gz from the compile job
#   EASY_APPLE_DISTRIBUTION_KEY EASY's own signing key (PEM, secret)
#   EASY_APPLE_CERTIFICATE      its Apple Distribution certificate (base64, public)
#   EASY_APPLE_PROFILE          EASY's App Store profile (base64, public)
#   EASY_APPLE_TEAM_ID          the team ID (public)
#
# The result can only go to the team's own testers. For outside testers, which
# Apple reviews first, set EASY_TESTFLIGHT_INTERNAL_ONLY=false.
set +x
set -euo pipefail
ulimit -c 0
source distribution/common.sh

step="${1:?compile or sign}"
read_build "${2:-}" "${3:-}"
internal_only="${EASY_TESTFLIGHT_INTERNAL_ONLY:-true}"
[[ "$internal_only" =~ ^(true|false)$ ]] || fail "EASY_TESTFLIGHT_INTERNAL_ONLY must be true or false"
umask 077
out="${EASY_BUILD_DIR:?a private folder outside the repository}/ios-$flavor-$number"
compiled="$out/unsigned.tar.gz"

compile() {
  local kind workspaces
  refuse_credentials
  [ ! -e "$out" ] || fail "$out exists; use a new build number"
  kind="$(app_kind "${EASY_OFFLINE_DEMO:-false}")"
  [ "$kind" = connected ] || [ "$internal_only" = true ] ||
    fail "sample data requires internal TestFlight"
  mkdir -p "$out"
  # app.config.ts leaves every server out of the sample app.
  export EASY_SAMPLE="${EASY_OFFLINE_DEMO:-false}" EASY_STAFF_SAMPLE="${EASY_STAFF_SAMPLE:-false}"
  export APP_VARIANT="$flavor" EASY_BUILD_NUMBER="$number" CI=1
  bun x --no-install expo prebuild --clean --platform ios --no-install
  (cd ios && pod install)
  shopt -s nullglob
  workspaces=(ios/*.xcworkspace)
  [ "${#workspaces[@]}" -eq 1 ] || fail "expected one Xcode workspace"
  local entry
  entry="$PWD/$(entry_of "$kind")"
  xcodebuild archive COMPILATION_CACHE_ENABLE_CACHING=YES COMPILATION_CACHE_CAS_PATH="$HOME/Library/Caches/EASY-Xcode" ENTRY_FILE="$entry" \
    -workspace "${workspaces[0]}" \
    -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
    -configuration Release \
    -destination generic/platform=iOS \
    -archivePath "$out/EASY.xcarchive" \
    CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO
  local apps=("$out"/EASY.xcarchive/Products/Applications/*.app)
  [ "${#apps[@]}" = 1 ] || fail "expected one archived app"
  bash distribution/check-ios-scene.sh "${apps[0]}"
  COPYFILE_DISABLE=1 tar -czf "$compiled" -C "$out" EASY.xcarchive
  echo "Unsigned archive: $(sha256 "$compiled")"
}

# Unpacks plain files and folders of the archive only, so nothing in it can
# reach a file outside $1.
unpack() {
  local names kinds
  names="$(tar -tzf "$compiled")"
  kinds="$(tar -tvzf "$compiled" | cut -c 1 | sort -u | tr -d '\n')"
  [[ "$kinds" =~ ^[d-]+$ ]] || fail "the archive contains links or special files"
  ! grep -Evq '^EASY\.xcarchive(/|$)' <<< "$names" || fail "the archive contains other files"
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

sign() {
  local id profile uuid password options ipas key="${EASY_APPLE_DISTRIBUTION_KEY:-}"
  # No program started below inherits the key.
  unset EASY_APPLE_DISTRIBUTION_KEY
  only_github_hosted
  [ -s "$compiled" ] || fail "the compiled archive is missing"
  same_file "$compiled" "${EASY_COMPILED_SHA256:-}"
  [[ "$key" == "-----BEGIN "*"PRIVATE KEY-----"* ]] || fail "EASY_APPLE_DISTRIBUTION_KEY is not a key"
  [[ "${EASY_APPLE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || fail "EASY_APPLE_TEAM_ID is not an Apple team ID"
  [ -n "${EASY_APPLE_CERTIFICATE:-}" ] || fail "EASY_APPLE_CERTIFICATE is missing"
  [ -n "${EASY_APPLE_PROFILE:-}" ] || fail "EASY_APPLE_PROFILE is missing"

  work="$(mktemp -d)"
  trap cleanup EXIT
  unpack "$work"
  id="$(app_id)"
  /usr/bin/base64 -D <<< "$EASY_APPLE_CERTIFICATE" > "$work/certificate.cer"
  /usr/bin/base64 -D <<< "$EASY_APPLE_PROFILE" > "$work/easy.mobileprovision"
  profile="$work/profile.plist"
  security cms -D -i "$work/easy.mobileprovision" > "$profile"
  [ "$(/usr/libexec/PlistBuddy -c 'Print Entitlements:application-identifier' "$profile")" = "$EASY_APPLE_TEAM_ID.$id" ] ||
    fail "the profile belongs to another app"
  # The profile accepts EASY's certificate only, never one of another app.
  plutil -extract DeveloperCertificates.0 raw -o - "$profile" | /usr/bin/base64 -D > "$work/allowed.cer"
  cmp -s "$work/allowed.cer" "$work/certificate.cer" || fail "the profile belongs to another certificate"
  ! plutil -extract DeveloperCertificates.1 raw -o /dev/null "$profile" > /dev/null 2>&1 ||
    fail "the profile accepts more than one certificate"
  uuid="$(/usr/libexec/PlistBuddy -c 'Print UUID' "$profile")"
  [[ "$uuid" =~ ^[0-9A-Fa-f-]{36}$ ]] || fail "the profile has no valid UUID"

  # Everything `security` prints stays out of the public log.
  keychain="$work/signing.keychain-db"
  password="$(/usr/bin/openssl rand -hex 32)"
  [[ "$work" =~ ^/[a-zA-Z0-9_./-]+$ ]] || fail "unsafe temporary path"
  printf '%s\n' "$key" > "$work/key.pem"
  printf '%s\n' "$password" > "$work/password"
  # Apple's own openssl writes the older format that `security` can import.
  {
    /usr/bin/openssl x509 -inform DER -in "$work/certificate.cer" -out "$work/certificate.pem" &&
      /usr/bin/openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/certificate.pem" \
        -passout "file:$work/password" -out "$work/easy.p12"
  } > /dev/null 2>&1 || fail "the signing key does not belong to the certificate"
  # Interactive mode accepts one command per pipe. The shell builtin keeps
  # the password off both process argument lists and logs.
  private_security() {
    builtin printf '%s\n' "$1" | /usr/bin/security -i >/dev/null 2>&1
  }
  {
    private_security "create-keychain -p $password $keychain" &&
      security set-keychain-settings -lut 3600 "$keychain" &&
      private_security "unlock-keychain -p $password $keychain" &&
      private_security "import $work/easy.p12 -P $password -T /usr/bin/codesign -T /usr/bin/security -f pkcs12 -k $keychain" &&
      private_security "set-key-partition-list -S apple-tool:,apple: -s -k $password $keychain"
  } > /dev/null 2>&1 || fail "could not open the signing certificate"
  unset password key
  local fingerprint
  fingerprint="$(shasum -a 1 "$work/certificate.cer" | cut -d ' ' -f1 | tr '[:lower:]' '[:upper:]')"
  security find-identity -v -p codesigning "$keychain" | grep -F "$fingerprint" >/dev/null ||
    fail "missing EASY signing identity"
  # Xcode only discovers identities on the runner's search list.
  security list-keychains -d user -s "$keychain" login.keychain-db
  security find-identity -v -p codesigning | grep -F "$fingerprint" >/dev/null ||
    fail "EASY signing identity is not visible to Xcode"
  rm -f "$work/key.pem" "$work/easy.p12" "$work/password"
  local profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
  mkdir -p "$profiles"
  ln "$work/easy.mobileprovision" "$profiles/$uuid.mobileprovision" || fail "cannot install a fresh profile"
  installed="$profiles/$uuid.mobileprovision"

  options="$work/ExportOptions.plist"
  plutil -create xml1 "$options"
  plutil -insert method -string app-store-connect "$options"
  plutil -insert destination -string export "$options"
  plutil -insert signingStyle -string manual "$options"
  plutil -insert signingCertificate -string "$fingerprint" "$options"
  plutil -insert teamID -string "$EASY_APPLE_TEAM_ID" "$options"
  plutil -insert provisioningProfiles -json "{\"$id\":\"$uuid\"}" "$options"
  plutil -insert manageAppVersionAndBuildNumber -bool false "$options"
  plutil -insert testFlightInternalTestingOnly -bool "$internal_only" "$options"
  plutil -insert uploadSymbols -bool true "$options"
  if ! xcodebuild -exportArchive -archivePath "$work/EASY.xcarchive" -exportPath "$work/export" \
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
