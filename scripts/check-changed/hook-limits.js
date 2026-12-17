// What each caller of the changed-files gate may skip, and how a skipped check
// is reported. A check that did not run never reads as a pass.

const COMMIT_LIMIT_MS = 60_000;
const COMMIT_TYPES_LIMIT_MS = 30_000;
const PUSH_LIMIT_MS = 15 * 60_000;

// The hub coordinates other machines and runs no heavy checks. `ttr check`
// refuses the same host.
function restrictedHost(hostname, env = {}) {
  const id = (env.TTR_HOST_ID ?? env.TTR_STORAGE_HOST_ID ?? '').trim();
  return hostname.includes('Mac-Mini-M4') || id === 'm4'
    ? 'this host runs no heavy checks; run `bun check:changed` for this commit on MacStudio1 or the M3'
    : null;
}

function queueReason({ enabled, occupied, effectiveLanes, waiting } = {}) {
  const busy =
    enabled && (waiting?.length > 0 || occupied?.length >= effectiveLanes);
  return busy ? 'every validation slot is busy' : null;
}

// The limit covers the whole hook from `startedAt`, so planning and waiting for
// a slot use the same time as the check.
function typeCheckLimits({ commitHook, hook }, host, startedAt) {
  if (commitHook)
    return {
      host,
      warmOnly: true,
      timeoutMs: COMMIT_TYPES_LIMIT_MS,
      startedAt,
    };
  return hook ? { host, timeoutMs: PUSH_LIMIT_MS, startedAt } : { host };
}

// Every command of a commit hook stops here, so a commit never waits longer.
function commandDeadline({ commitHook }, startedAt) {
  return commitHook ? startedAt + COMMIT_LIMIT_MS : undefined;
}

/**
 * Failures always block. An unchecked step blocks a direct run and a push,
 * except on a host that may not run it. A commit continues, because the push
 * runs the same check without these limits.
 */
function verdict(results, { commitHook, hook }, seconds) {
  const failed = results.filter((result) => result.status === 'fail');
  const open = results.filter((result) => result.status === 'unchecked');
  const lines = [];
  if (failed.length)
    lines.push(
      `check:changed: ${failed.length} failed in ${seconds}s (${failed.map((result) => result.step.id).join(', ')}).`
    );
  if (open.length)
    lines.push(
      `check:changed: INCOMPLETE, not a pass. ${open
        .map((result) => `${result.step.id}: ${result.detail}`)
        .join('; ')}.`
    );
  if (!lines.length) lines.push(`check:changed: all passed in ${seconds}s.`);
  if (commitHook && open.length)
    lines.push(
      `${open
        .map(({ step }) => (step.id === 'type-check' ? 'types' : step.id))
        .join(
          ', '
        )} NOT checked.${failed.length ? '' : ' The commit continues; the push or CI checks them.'}`
    );
  const blocking =
    !commitHook && open.some((result) => !hook || result.reason !== 'host');
  if (blocking && hook)
    lines.push(
      open.every((result) => result.reason === 'tool')
        ? 'The push is blocked. Run `bun check:changed` for this commit on a host that has the missing program, and push from there.'
        : 'The push is blocked. Run `bun check:changed --only type-check`, which has no time limit and keeps finished results, then push again.'
    );
  return { exitCode: failed.length || blocking ? 1 : 0, lines };
}

module.exports = {
  commandDeadline,
  queueReason,
  restrictedHost,
  typeCheckLimits,
  verdict,
};
