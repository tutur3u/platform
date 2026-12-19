#!/usr/bin/env bash
set -euo pipefail
phase=invalid
case "${1:-}" in
  route-tree|capture|realtime-preimage|restore|debug-pack|pack-graph) phase="$1" ;;
esac
finish() {
  result=$?
  code=MEET_RELEASE_SHELL_COMPLETE
  if [ "$result" -ne 0 ]; then code=MEET_RELEASE_SHELL_STOP; fi
  if [ -n "${RUNNER_TEMP:-}" ]; then
    printf '{"guardCode":"%s","phase":"%s","exitCode":%s}\n' "$code" "$phase" "$result" > "$RUNNER_TEMP/meet-release-$phase-result.json"
  fi
  if [ -n "${verify_dir:-}" ]; then rm -rf -- "$verify_dir"; fi
}
trap finish EXIT
serving() {
  node --input-type=module -e '
    import { settledServing } from "./scripts/ci/void-cf-publisher.mjs";
    const version = settledServing(process.argv[1]);
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(version)) {
      throw new Error("Invalid serving version");
    }
    console.log(version);
  ' "$1"
}
case "${1:-}" in
  pack-graph)
    set -- meet-native-run-*
    if [ -d "$1" ]; then tar -czf meet-native-evidence.tar.gz -- "$@"; fi
    ;;
  route-tree)
    route_tree=apps/meet/src/routeTree.gen.ts
    if [ ! -f "$route_tree" ]; then
      echo '::notice::Meet route tree is absent; no generated evidence captured'
      exit 0
    fi
    head_tracked=false
    if git cat-file -e "HEAD:$route_tree" 2>/dev/null; then
      head_tracked=true
    fi
    source_origin=unproven
    if [ "$MEET_ROUTE_TREE_BEFORE" = absent ] && [ "$head_tracked" = false ]; then
      case "$MEET_FRONTEND_BUILD_OUTCOME" in
        success|failure) source_origin=fresh-bootstrap ;;
      esac
    fi
    evidence="$RUNNER_TEMP/meet-route-tree-$SOURCE_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
    mkdir "$evidence"
    cp "$route_tree" "$evidence/routeTree.gen.ts"
    {
      printf 'expected_source_sha=%s\n' "$SOURCE_SHA"
      printf 'source_head=%s\n' "$(git rev-parse HEAD)"
      printf 'github_sha=%s\n' "$GITHUB_SHA"
      printf 'prebuild_state=%s\n' "$MEET_ROUTE_TREE_BEFORE"
      printf 'head_tracked=%s\n' "$head_tracked"
      printf 'build_outcome=%s\n' "$MEET_FRONTEND_BUILD_OUTCOME"
      printf 'source_origin=%s\n' "$source_origin"
      printf 'bun_lock_sha256=%s\n' "$(sha256sum bun.lock | cut -d ' ' -f 1)"
      printf 'route_tree_sha256=%s\n' "$(sha256sum "$evidence/routeTree.gen.ts" | cut -d ' ' -f 1)"
    } > "$evidence/source-receipt.txt"
    ;;
  capture)
    for service in frontend realtime; do
      worker=tuturuuu-meet
      if [ "$service" = realtime ]; then worker=tuturuuu-meet-realtime; fi
      bun x --no-install wrangler versions list --name "$worker" --json > "$RUNNER_TEMP/meet-$service-versions-raw.json"
      bun x --no-install wrangler deployments list --name "$worker" --json > "$RUNNER_TEMP/meet-$service-deployments-raw.json"
      jq -e '[.[] | {id, created_on: .metadata.created_on}] | select(length > 0) | select(all(.[]; (.id | type == "string") and (.created_on | type == "string")))' "$RUNNER_TEMP/meet-$service-versions-raw.json" > "$RUNNER_TEMP/meet-rollback-$service-versions.json"
      jq -e '[.[] | {id, created_on, versions}] | select(length > 0) | select(all(.[]; (.id | type == "string") and (.versions | length > 0)))' "$RUNNER_TEMP/meet-$service-deployments-raw.json" > "$RUNNER_TEMP/meet-rollback-$service-deployments.json"
      # Pin the exact serving version before any write: the active
      # deployment must be one version at 100%, or nothing is published.
      jq -e '[.[] | select(.created_on | type == "string")] | max_by(.created_on) | select(.versions | length == 1) | .versions[0] | select(.percentage == 100) | .version_id | select(type == "string" and test("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")) | {versionId: .}' "$RUNNER_TEMP/meet-$service-deployments-raw.json" > "$RUNNER_TEMP/meet-rollback-$service-target.json"
    done
    ;;
  realtime-preimage)
    version=$(serving tuturuuu-meet-realtime)
    jq -n --arg previous "$version" --arg message "$MEET_REALTIME_RELEASE_MESSAGE" \
      '{previous: $previous, message: $message}' > "$RUNNER_TEMP/meet-release-realtime-activation.json"
    ;;
  restore)
    status=0
    if [ -f "$RUNNER_TEMP/meet-release-realtime-activation.json" ]; then
      echo '::error::Meet realtime requires manual recovery after a possible traffic change'
      jq -c '{previous, message}' "$RUNNER_TEMP/meet-release-realtime-activation.json" ||
        echo '::error::Meet realtime activation receipt is unreadable'
      status=1
    fi
    evidence="$RUNNER_TEMP/meet-release-frontend-activation.json"
    if [ ! -f "$evidence" ]; then exit "$status"; fi
    uuid='^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    if ! target=$(jq -er --arg uuid "$uuid" '.previous | select(test($uuid))' "$evidence") ||
       ! activated=$(jq -er --arg uuid "$uuid" '.activated | select(test($uuid))' "$evidence") ||
       [ "$activated" = "$target" ]; then
      echo '::error::Meet frontend rollback requires manual recovery: invalid activation evidence'
      exit 1
    fi
    if ! current=$(serving tuturuuu-meet) || [ "$current" != "$activated" ]; then
      echo "::error::Meet frontend rollback requires manual recovery: previous=$target activated=$activated serving=${current:-unknown}"
      exit 1
    fi
    # GH-446 (GH-1664, Desk e E218d): restore only a pre-image at or after the
    # floor that binds the coordination signer; a refusal writes nothing.
    source=$(jq -r '.previousSource // ""' "$evidence")
    if ! node scripts/ci/void-cf-rollback-guard.mjs check --worker tuturuuu-meet --version "$target" --source "$source"; then
      echo "::error::Meet frontend rollback refused by the GH-446 floor guard: previous=$target activated=$activated stays serving"
      exit 1
    fi
    bun x --no-install wrangler versions deploy "$target@100%" --name tuturuuu-meet --message "Restore frontend after failed $GITHUB_SHA" --yes || status=1
    if ! restored=$(serving tuturuuu-meet) || [ "$restored" != "$target" ]; then
      echo '::error::Meet frontend is not serving its pinned version'
      status=1
    fi
    exit "$status"
    ;;
  debug-pack)
    test "$(git rev-parse HEAD)" = "$SOURCE_SHA"
    GITHUB_SHA="$SOURCE_SHA" node scripts/ci/verify-meet-start-output.js verify apps/meet apps/meet/meet-artifact.json
    pointer=.wrangler/deploy/config.json
    if [ -f apps/meet/.void/preview-deploy-config.json ]; then
      pointer=.void/preview-deploy-config.json
    fi
    tar -czf "$RUNNER_TEMP/meet-debug-sealed-source.tar.gz" -C apps/meet dist "$pointer" meet-artifact.json
    verify_dir="$(mktemp -d "${RUNNER_TEMP:?}/meet-debug-verify.XXXXXX")"
    tar -xzf "$RUNNER_TEMP/meet-debug-sealed-source.tar.gz" -C "$verify_dir"
    cmp "apps/meet/meet-artifact.json" "$verify_dir/meet-artifact.json"
    GITHUB_SHA="$SOURCE_SHA" node scripts/ci/verify-meet-start-output.js verify "$verify_dir" "$verify_dir/meet-artifact.json"
    GITHUB_SHA="$SOURCE_SHA" node scripts/ci/verify-meet-start-output.js verify apps/meet apps/meet/meet-artifact.json
    printf 'classification=DEBUG sealed source; NOT qualified release\nexpected_source_sha=%s\ncheckout_head=%s\ngithub_sha=%s\nworkflow_source_sha=%s\nevent_name=%s\nrun_id=%s\nrun_attempt=%s\n' "$SOURCE_SHA" "$(git rev-parse HEAD)" "$GITHUB_SHA" "$WORKFLOW_SOURCE_SHA" "$GITHUB_EVENT_NAME" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" > "$RUNNER_TEMP/meet-debug-sealed-source.txt"
    sha256sum "$RUNNER_TEMP/meet-debug-sealed-source.tar.gz" "apps/meet/meet-artifact.json" >> "$RUNNER_TEMP/meet-debug-sealed-source.txt"
    ;;
  *) echo "MEET_RELEASE_OPERATION_INVALID" >&2; exit 1 ;;
esac
