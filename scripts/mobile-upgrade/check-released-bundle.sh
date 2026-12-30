#!/usr/bin/env bash
# Says in plain words when GitHub no longer has the released Flutter bundle.
# Artifacts expire, and the download step names neither the cause nor the way on.
#
#   check-released-bundle.sh <owner/repository> <run> <artifact>
set -euo pipefail

repository="${1:?owner/repository}"; run="${2:?run}"; artifact="${3:?artifact}"
stop() {
  echo "::error title=No released Flutter bundle::$1 Start the workflow again with flutter_run, flutter_artifact and flutter_sha256 of a store build that GitHub still keeps."
  exit 1
}
[[ "$run" =~ ^[1-9][0-9]*$ ]] || stop "\"$run\" is not a run number."

# Only a missing run means that the bundle is gone; other failures are shown.
if ! found="$(gh api --method GET "repos/$repository/actions/runs/$run/artifacts" -f name="$artifact" 2>&1)"; then
  [[ "$found" != *'HTTP 404'* ]] || stop "Run $run does not exist any more."
  echo "$found" >&2
  exit 1
fi
newest="$(jq -c '[.artifacts[]] | sort_by(.created_at) | last // empty' <<< "$found")"
[ -n "$newest" ] || stop "Run $run has no artifact named $artifact."
expires="$(jq -r .expires_at <<< "$newest")"
[ "$(jq -r .expired <<< "$newest")" = false ] || stop "The artifact $artifact of run $run expired on $expires."
echo "The artifact $artifact of run $run is available until $expires."
