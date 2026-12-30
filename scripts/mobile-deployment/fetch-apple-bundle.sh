#!/usr/bin/env bash
# Fetch the Apple deployment bundle (Android's with --platform android) with
# the job's OIDC token and hydrate it.
#
# Usage: fetch-apple-bundle.sh <name> [--env-json <path>] [--mobile-root <dir>] [--platform <ios|android>]
#
# When --env-json is given, hydrated variables are written only to that 0600
# JSON file (never GITHUB_ENV), and the raw bundle/OIDC files are removed right
# after hydration.
set -euo pipefail
umask 077

name="${1:?name}"
shift
env_json=""
mobile_root="$PWD"
platform=ios
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-json)
      env_json="${2:?env-json path}"
      shift 2
      ;;
    --mobile-root)
      mobile_root="${2:?mobile-root path}"
      shift 2
      ;;
    --platform)
      platform="${2:?platform}"
      [[ "$platform" =~ ^(android|ios)$ ]] || { echo "Unknown platform" >&2; exit 1; }
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

: "${RUNNER_TEMP:?}" "${MOBILE_DEPLOYMENT_CI_TOKEN:?}"
: "${ACTIONS_ID_TOKEN_REQUEST_URL:?}" "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?}"

bundle_path="$RUNNER_TEMP/mobile-deployment-${name}.json"
oidc_response="$RUNNER_TEMP/mobile-deployment-${name}.oidc"
cleanup_fetch() {
  rm -f "$bundle_path" "$bundle_path.headers" "$oidc_response"
}
trap cleanup_fetch EXIT

oidc_url="${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=tuturuuu-mobile-deployment"
curl -fsSL \
  -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
  "$oidc_url" \
  -o "$oidc_response"
oidc_token="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).value)' "$oidc_response")"

# Without -f, curl keeps the status so a failure is summarized from bounded
# fields; the helper never prints a successful bundle. No -L: the credential
# headers must never follow a redirect, so a redirect is reported as a failed fetch.
bundle_status="$(curl -sS \
  -H "Authorization: Bearer ${MOBILE_DEPLOYMENT_CI_TOKEN}" \
  -H "X-GitHub-OIDC-Token: ${oidc_token}" \
  -D "$bundle_path.headers" \
  -w '%{http_code}' \
  "https://infrastructure.tuturuuu.com/api/v1/mobile-deployment/bundle?environment=production&platform=$platform" \
  -o "$bundle_path")"
scripts="$(cd "$(dirname "$0")" && pwd)"
node "$scripts/bundle-response.mjs" "$bundle_status" "$bundle_path.headers" "$bundle_path"
hydrate_args=(
  --platform "$platform"
  --bundle "$bundle_path"
  --mobile-root "$mobile_root"
)
if [ -n "$env_json" ]; then
  hydrate_args+=(--env-json "$env_json")
  GITHUB_ENV="" node "$scripts/hydrate-bundle.mjs" "${hydrate_args[@]}"
else
  node "$scripts/hydrate-bundle.mjs" "${hydrate_args[@]}"
fi
