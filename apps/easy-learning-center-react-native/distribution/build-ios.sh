#!/usr/bin/env bash
# Build one EASY iPhone app for App Store Connect. Uploads nothing.
#
#   build-ios.sh archive <staging|production> <build number>
#   build-ios.sh sign    <staging|production> <build number>
#
# Run both from the app folder with EASY_BUILD_DIR set to the same private
# folder and the public values listed in README.md. `archive` compiles without
# signing and refuses Apple credentials, so no dependency's build script ever
# runs next to them. `sign` runs no dependency code and must run in its own job.
#
# `sign` works only on a GitHub-hosted runner and takes the files that
# scripts/mobile-deployment/with-apple-bundle.mjs passes to its command:
#   APPLE_TEAM_ID
#   APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH
#   APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD
# and EASY's own App Store profile in EASY_APPLE_PROFILE_PATH.
#
# The result can only go to the team's own testers. For outside testers, which
# Apple reviews first, set EASY_TESTFLIGHT_INTERNAL_ONLY=false.
set -euo pipefail

step="${1:?archive or sign}"; flavor="${2:?staging or production}"; number="${3:?build number}"
fail() { echo "EASY iOS build: $1" >&2; exit 1; }

case "$flavor" in staging | production) ;; *) fail "unknown store flavor $flavor" ;; esac
[[ "$number" =~ ^[1-9][0-9]{0,8}$ ]] || fail "the build number must be a whole number from 1"
for name in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
  API_BASE_URL TURNSTILE_SITE_KEY TURNSTILE_BASE_URL; do
  [ -n "${!name:-}" ] || fail "$name is missing"
done
internal_only="${EASY_TESTFLIGHT_INTERNAL_ONLY:-true}"
[[ "$internal_only" =~ ^(true|false)$ ]] || fail "EASY_TESTFLIGHT_INTERNAL_ONLY must be true or false"

umask 077
out="${EASY_BUILD_DIR:?a private folder outside the repository}/ios-$flavor-$number"
archive="$out/EASY.xcarchive"

compile() {
  local name workspaces
  for name in APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD \
    APP_STORE_CONNECT_PRIVATE_KEY_PATH MOBILE_DEPLOYMENT_CI_TOKEN; do
    [ -z "${!name:-}" ] || fail "do not compile next to $name"
  done
  [ ! -e "$out" ] || fail "$out exists; use a new build number"
  mkdir -p "$out"
  export APP_VARIANT="$flavor" EASY_BUILD_NUMBER="$number" CI=1
  bunx expo prebuild --clean --platform ios --no-install
  (cd ios && pod install)
  shopt -s nullglob
  workspaces=(ios/*.xcworkspace)
  [ "${#workspaces[@]}" -eq 1 ] || fail "expected one Xcode workspace"
  xcodebuild archive \
    -workspace "${workspaces[0]}" \
    -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
    -configuration Release \
    -destination generic/platform=iOS \
    -archivePath "$archive" \
    CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO
  echo "Unsigned archive: $archive"
}

# Used by the trap, so they outlive the function that sets them.
work=""; keychain=""; installed=""
cleanup() {
  [ -z "$keychain" ] || security delete-keychain "$keychain" > /dev/null 2>&1 || true
  [ -z "$installed" ] || rm -f "$installed"
  [ -z "$work" ] || rm -rf "$work"
}

sign() {
  local id profile uuid password options ipas
  [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || fail "signing runs only on a GitHub-hosted runner"
  [ -d "$archive" ] || fail "run archive first"
  [[ "${APPLE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || fail "APPLE_TEAM_ID is not an Apple team ID"
  [ -s "${APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH:-}" ] || fail "the certificate file is missing"
  [ -s "${EASY_APPLE_PROFILE_PATH:-}" ] || fail "EASY's profile is missing"

  work="$(mktemp -d)"
  trap cleanup EXIT
  id="$(node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor")"
  profile="$work/profile.plist"
  security cms -D -i "$EASY_APPLE_PROFILE_PATH" > "$profile"
  [ "$(/usr/libexec/PlistBuddy -c 'Print Entitlements:application-identifier' "$profile")" = "$APPLE_TEAM_ID.$id" ] ||
    fail "the profile belongs to another app"
  uuid="$(/usr/libexec/PlistBuddy -c 'Print UUID' "$profile")"
  [[ "$uuid" =~ ^[0-9A-Fa-f-]{36}$ ]] || fail "the profile has no valid UUID"

  # Everything `security` prints stays out of the public log.
  keychain="$work/signing.keychain-db"
  password="$(openssl rand -hex 32)"
  echo "::add-mask::$password"
  {
    security create-keychain -p "$password" "$keychain" &&
      security set-keychain-settings -lut 3600 "$keychain" &&
      security unlock-keychain -p "$password" "$keychain" &&
      security import "$APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH" \
        -P "${APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD:-}" \
        -T /usr/bin/codesign -T /usr/bin/security -f pkcs12 -k "$keychain" &&
      security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" &&
      security list-keychains -d user -s "$keychain" login.keychain-db
  } > /dev/null 2>&1 || fail "could not open the signing certificate"
  mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
  installed="$HOME/Library/MobileDevice/Provisioning Profiles/$uuid.mobileprovision"
  cp "$EASY_APPLE_PROFILE_PATH" "$installed"

  options="$work/ExportOptions.plist"
  plutil -create xml1 "$options"
  plutil -insert method -string app-store-connect "$options"
  plutil -insert destination -string export "$options"
  plutil -insert signingStyle -string manual "$options"
  plutil -insert signingCertificate -string "Apple Distribution" "$options"
  plutil -insert teamID -string "$APPLE_TEAM_ID" "$options"
  plutil -insert provisioningProfiles -json "{\"$id\":\"$uuid\"}" "$options"
  plutil -insert manageAppVersionAndBuildNumber -bool false "$options"
  plutil -insert testFlightInternalTestingOnly -bool "$internal_only" "$options"
  plutil -insert uploadSymbols -bool true "$options"
  if ! xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/export" \
    -exportOptionsPlist "$options" > "$work/export.log" 2>&1; then
    grep '^error: ' "$work/export.log" >&2 || true
    fail "signing failed"
  fi
  shopt -s nullglob
  ipas=("$out"/export/*.ipa)
  [ "${#ipas[@]}" -eq 1 ] || fail "expected one signed app"
  bash distribution/verify-ipa.sh "${ipas[0]}" "$flavor" "$number"
}

case "$step" in
  archive) compile ;;
  sign) sign ;;
  *) fail "unknown step $step" ;;
esac
