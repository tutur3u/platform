// The one-time replacement rule for a serving Worker whose live build-info
// cannot be read, split out of serving-workers.mjs to keep it reviewable.
const SHA = /^[0-9a-f]{40}$/;
const VERSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * A Worker whose serving build exposes no readable build-info is replaced only
 * when its single serving version is the exact version the app config pins in
 * `unreadableLiveBaseline`, and only on the guarded publish path, which never
 * reads build-info before it assigns. The pin names what is replaced, its
 * source commit and its rollback. The source decision then runs against that
 * commit, so the candidate must descend from it. Once the publish moves
 * traffic the pin no longer matches, so it admits one replacement at most.
 * Rehearsals and supersede dispatches keep the ordinary source decision.
 */
export function unreadableBaseline(
  config,
  live,
  serving,
  { mode, supersede, guarded }
) {
  const baseline = config.unreadableLiveBaseline;
  if (!baseline) return undefined;
  if (
    !VERSION_ID.test(baseline.versionId ?? '') ||
    !SHA.test(baseline.commit ?? '') ||
    typeof baseline.reason !== 'string' ||
    !baseline.reason.trim()
  )
    throw new Error(
      'unreadableLiveBaseline needs a version id, a 40-hex commit and a reason'
    );
  if (mode !== 'publish' || supersede || !guarded) return undefined;
  if (SHA.test(live ?? '')) return undefined;
  return serving === baseline.versionId ? baseline : undefined;
}
