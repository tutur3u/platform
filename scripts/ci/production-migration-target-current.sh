#!/usr/bin/env bash
# Proves the production migration target is still current on main: it is the
# live main tip, or an ancestor of it whose migrations directory is unchanged
# at the tip. A target superseded by a migration change (a revert or a newer
# migration) refuses; the newer commit's own run applies main instead.
set -euo pipefail

fail() {
  echo "::error::Production migration target is not current on main: $1"
  exit 1
}

[ -n "${GITHUB_REPOSITORY:-}" ] || fail "GITHUB_REPOSITORY is unset"
[[ "${TARGET_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail "TARGET_SHA is not a full commit SHA"

tip="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" \
  --jq '.object | if .type == "commit" then .sha else "" end')"
[[ "$tip" =~ ^[0-9a-f]{40}$ ]] || fail "main did not resolve to a commit"

if [ "$tip" = "$TARGET_SHA" ]; then
  echo "Target $TARGET_SHA is the main tip."
  exit 0
fi

status="$(gh api "repos/$GITHUB_REPOSITORY/compare/$TARGET_SHA...$tip" --jq .status)"
[ "$status" = ahead ] || fail "main tip $tip does not descend from $TARGET_SHA ($status)"

migrations_tree() {
  gh api "repos/$GITHUB_REPOSITORY/contents/apps/database/supabase?ref=$1" \
    --jq '.[] | select(.type == "dir" and .name == "migrations") | .sha'
}
target_tree="$(migrations_tree "$TARGET_SHA")"
tip_tree="$(migrations_tree "$tip")"
[[ "$target_tree" =~ ^[0-9a-f]{40}$ ]] || fail "cannot read the target migrations tree"
[ "$target_tree" = "$tip_tree" ] || fail "migrations changed on main since $TARGET_SHA (tip $tip)"
echo "Target $TARGET_SHA is behind main tip $tip with an identical migrations tree."
