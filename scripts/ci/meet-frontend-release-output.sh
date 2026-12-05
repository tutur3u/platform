#!/usr/bin/env bash
set -euo pipefail
GITHUB_SHA="$SOURCE_SHA" node ../../scripts/ci/verify-meet-start-output.js verify . meet-artifact.json
case "$TTR_ONE_ORIGIN_MEET" in off|shadow|on) ;; *) echo '::error::TTR_ONE_ORIGIN_MEET must be off, shadow or on'; exit 1 ;; esac
case "$TTR_ONE_ORIGIN_MEET_REDIRECT_STATUS" in 301|302|307) ;; *) echo '::error::TTR_ONE_ORIGIN_MEET_REDIRECT_STATUS must be 301, 302 or 307'; exit 1 ;; esac
case "$MEET_AI_RELEASE" in contained|paid-and-staff) ;; *) echo '::error::MEET_AI_RELEASE must be contained or paid-and-staff'; exit 1 ;; esac
case "$MEET_UX_V2" in true|false) ;; *) echo '::error::MEET_UX_V2 must be true or false'; exit 1 ;; esac
case "$MEET_GUEST_WHITEBOARD" in true|false) ;; *) echo '::error::MEET_GUEST_WHITEBOARD must be true or false'; exit 1 ;; esac
case "$MEET_GUEST_WHITEBOARD_DRAW" in true|false) ;; *) echo '::error::MEET_GUEST_WHITEBOARD_DRAW must be true or false'; exit 1 ;; esac
export CF_SEND_TELEMETRY=false
inspection=$(node ../../scripts/ci/meet-frontend-release.mjs inspect)
PAID_TIER_SECRET=$(jq -er '.paidTierSecret | tostring' <<< "$inspection")
serving=$(jq -er '.version' <<< "$inspection")
out="$RUNNER_TEMP/meet-cf-output"
output_args=(--config "$1" --out "$out" --sha "$SOURCE_SHA"
  --var "TTR_ONE_ORIGIN_MEET=$TTR_ONE_ORIGIN_MEET"
  --var "TTR_ONE_ORIGIN_MEET_REDIRECT_STATUS=$TTR_ONE_ORIGIN_MEET_REDIRECT_STATUS"
  --var "MEET_UX_V2=$MEET_UX_V2"
  --var "MEET_MIRA_SEARCH_ENABLED=$MEET_MIRA_SEARCH_ENABLED"
  --var "MEET_GUEST_WHITEBOARD=$MEET_GUEST_WHITEBOARD"
  --var "MEET_GUEST_WHITEBOARD_DRAW=$MEET_GUEST_WHITEBOARD_DRAW"
  --var "MEET_EVENT_GUEST_JOIN_LIMIT=$MEET_EVENT_GUEST_JOIN_LIMIT"
  --var "MEET_GUEST_JOIN_NETWORK_HOURLY_LIMIT=$MEET_GUEST_JOIN_NETWORK_HOURLY_LIMIT"
  --var "MEET_GUEST_JOIN_LIMIT=$MEET_GUEST_JOIN_LIMIT"
  --var MEET_AI_PER_SPEAKER=true
  --var "MEET_AI_PER_SPEAKER_WORKSPACES=$MEET_AI_PER_SPEAKER_WORKSPACES")
if [ "$MEET_AI_RELEASE" = contained ]; then
  output_args+=(--var MEET_AI_DISABLED=true)
  if [ "$PAID_TIER_SECRET" != true ]; then
    output_args+=(--var MEET_PAID_TIER_HOSTING_ENABLED=false)
  fi
fi
if [ "$MEET_AI_RELEASE" = paid-and-staff ]; then
  output_args+=(--var MEET_AI_DISABLED=false)
  if [ "$PAID_TIER_SECRET" = true ]; then
    echo '::notice::paid-tier hosting comes from the Worker secret MEET_PAID_TIER_HOSTING_ENABLED; only its exact value true enables it'
  else
    output_args+=(--var MEET_PAID_TIER_HOSTING_ENABLED=true)
  fi
fi
node ../../scripts/ci/void-cf-output.mjs "${output_args[@]}"
node ../../scripts/ci/meet-frontend-release.mjs "$2" "$out" "$SOURCE_SHA" "$serving"
