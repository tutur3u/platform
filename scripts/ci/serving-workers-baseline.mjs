import { stampValue } from './serving-worker-stamp.mjs';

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

/**
 * requireMatchingOrigin accepts a serving version whose message does not name
 * the live build only when `handUploadedBaseline` pins it, with a reason, and
 * the live build-info reports a commit for the source decision. A pin with a
 * commit also needs build-info to report that commit as the app's own, so not
 * for the app `other` (otherBuildApp). A pin without one is
 * for a Worker whose build-info answers from another app and follows that
 * app's deploys: it matches only the single 100% version the Cloudflare
 * deployment readback reports, never a build-info commit. Once the publish
 * moves traffic the pin no longer matches.
 */
export function handUploadedBaselineAccepted(
  baseline,
  live,
  serving,
  other = ''
) {
  if (!baseline || !SHA.test(live ?? '')) return false;
  if (typeof baseline.reason !== 'string' || !baseline.reason.trim())
    return false;
  if (baseline.commit !== undefined)
    return (
      !other &&
      live === baseline.commit &&
      (!baseline.versionId || serving === baseline.versionId)
    );
  return (
    VERSION_ID.test(baseline.versionId ?? '') && serving === baseline.versionId
  );
}

/**
 * A hand upload built from a commit that never reached main has a live
 * build that no main commit descends from, so the source decision would
 * refuse every candidate. A pin marked `offBranch` with both its commit and
 * serving version names that build for the one replacement: once the pin is
 * accepted, the source decision may supersede exactly that commit. Any other
 * live commit or version, a pin without `offBranch`, or any mode other than
 * `publish` keeps the ancestry rule, so a rehearsal never supersedes.
 */
export function handUploadedSupersede(baseline, live, serving, mode) {
  if (mode !== 'publish' || baseline?.offBranch !== true) return '';
  if (
    !SHA.test(baseline.commit ?? '') ||
    !VERSION_ID.test(baseline.versionId ?? '')
  )
    return '';
  return handUploadedBaselineAccepted(baseline, live, serving) ? live : '';
}

/**
 * The decision when the live build-info answers for `other` instead of this
 * app: that commit is neither skipped on nor compared. Only an accepted pin,
 * which names the serving version, still lets the source replace it.
 */
export function otherAppDecision(other, pinAccepted) {
  const reason = `live build-info answers for ${other}, not for this app`;
  return { action: pinAccepted ? 'publish' : 'refuse', reason };
}

/** Skip when live already serves the source; refuse anything but a fast-forward. */
export function sourceDecision(live, sha, isAncestor, supersede = '') {
  if (!SHA.test(live ?? ''))
    return { action: 'refuse', reason: 'live build identity unreadable' };
  if (live === sha)
    return { action: 'skip', reason: 'live already serves the source' };
  if (!isAncestor(live, sha)) {
    // An ACKed catch-up names the exact off-branch build it replaces; a live
    // build that already contains the source is never replaced.
    if (supersede && supersede === live && !isAncestor(sha, live))
      return { action: 'publish', superseded: live };
    return {
      action: 'refuse',
      reason: `live ${live} is not an ancestor of ${sha}`,
    };
  }
  return { action: 'publish' };
}

export function sameVersions(actual, expected) {
  const shape = (list) =>
    JSON.stringify(
      [...list]
        .map(({ version_id, percentage }) => [version_id, percentage])
        .sort()
    );
  return shape(actual) === shape(expected);
}

export function servingSourceDecision({
  app,
  liveInfo,
  servingMessage,
  observedSha,
  live,
  other,
  serving,
  config,
  mode,
  supersede,
  guardPublisherWrites,
  record,
  requireMatchingOrigin,
  sha,
  isAncestor,
}) {
  const servingMessageMatches =
    !other &&
    SHA.test(live ?? '') &&
    Boolean(servingMessage?.split(/\s+/u).includes(live));
  const unreadable = unreadableBaseline(config, live, serving, {
    mode,
    supersede,
    guarded: guardPublisherWrites,
  });
  if (unreadable)
    record('unreadable-live-baseline-accepted', {
      servingVersion: serving,
      commit: unreadable.commit,
      reason: unreadable.reason,
    });
  if (
    observedSha &&
    (other ||
      !SHA.test(observedSha) ||
      (unreadable?.commit ?? live) !== observedSha)
  ) {
    throw new Error('Serving source differs from the observed live commit');
  }
  if (observedSha) {
    if (!unreadable && liveInfo.status !== 200)
      throw new Error('Serving build-info did not return HTTP 200');
    if (
      !unreadable &&
      liveInfo.build == null &&
      servingMessage !== `${app} ${observedSha}`
    )
      throw new Error(
        'The verification origin does not prove the active Worker version'
      );
    if (
      liveInfo.build != null &&
      liveInfo.build !== stampValue(config.worker, serving)
    )
      throw new Error(
        'Serving build stamp differs from the active Worker version'
      );
  }
  let pinned = '';
  let accepted = false;
  if (requireMatchingOrigin && !servingMessageMatches && !unreadable) {
    const baseline = config.handUploadedBaseline;
    pinned = handUploadedSupersede(baseline, live, serving, mode);
    accepted = handUploadedBaselineAccepted(baseline, live, serving, other);
    if (!accepted)
      throw new Error(
        'The verification origin does not prove the active Worker version'
      );
    record('hand-uploaded-baseline-accepted', {
      live,
      servingVersion: serving,
      ...baseline,
    });
  }
  return other
    ? otherAppDecision(other, accepted)
    : sourceDecision(
        unreadable ? unreadable.commit : live,
        sha,
        isAncestor,
        observedSha ? '' : supersede || pinned
      );
}
