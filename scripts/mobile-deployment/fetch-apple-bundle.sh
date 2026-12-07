#!/usr/bin/env bash
# Fetch the Apple deployment bundle with the job's OIDC token and hydrate it.
#
# Usage: fetch-apple-bundle.sh <name>   (run from apps/mobile)
#
# <name> keeps one job's temporary files apart: they all start with
# $RUNNER_TEMP/mobile-deployment-<name>. and the caller removes them.
set -euo pipefail
umask 077

name="${1:?name}"
: "${RUNNER_TEMP:?}" "${MOBILE_DEPLOYMENT_CI_TOKEN:?}"
: "${ACTIONS_ID_TOKEN_REQUEST_URL:?}" "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?}"

bundle_path="$RUNNER_TEMP/mobile-deployment-${name}.json"
oidc_response="$RUNNER_TEMP/mobile-deployment-${name}.oidc"
oidc_url="${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=tuturuuu-mobile-deployment"
curl -fsSL \
  -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
  "$oidc_url" \
  -o "$oidc_response"
oidc_token="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).value)' "$oidc_response")"

# Without -f, curl keeps the status so a failure is summarized from bounded
# fields; the helper never prints a successful bundle. No -L: the credential
# headers must never follow a redirect, so a redirect is a failed fetch.
bundle_status="$(curl -sS \
  -H "Authorization: Bearer ${MOBILE_DEPLOYMENT_CI_TOKEN}" \
  -H "X-GitHub-OIDC-Token: ${oidc_token}" \
  -D "$bundle_path.headers" \
  -w '%{http_code}' \
  "https://infrastructure.tuturuuu.com/api/v1/mobile-deployment/bundle?environment=production&platform=ios" \
  -o "$bundle_path")"
scripts="$(cd "$(dirname "$0")" && pwd)"
node "$scripts/bundle-response.mjs" "$bundle_status" "$bundle_path.headers" "$bundle_path"
node "$scripts/hydrate-bundle.mjs" \
  --platform ios \
  --bundle "$bundle_path" \
  --mobile-root "$PWD"
