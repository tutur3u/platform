// Recovery for serving-worker publication (serving-workers.mjs).
//
// Every recovery (unstage after the smoke, rollback after a failed assign)
// runs inside its own window (serving-workers-deadline.mjs), opened when the
// recovery starts, so a stage or smoke that used its whole window never
// shortens the time reserved for restoring the serving version. A recovery
// that cannot finish inside its window fails loudly with the last
// deployment it observed, so an operator knows whether a stage is left.
//
// The active listing lags writes, so the absence of a write in it proves
// nothing. A write whose response never arrived, or whose ID the listing
// does not show yet, is looked for until the reads run out; one that never
// shows up is recorded as `write-unconfirmed`, which makes the publication
// uncertain rather than restored or not serving.
import { boundedSleep, openWindow } from './serving-workers-deadline.mjs';
import { rollbackFloorGuard } from './rollback-floor-guard.mjs';

/** Consecutive identical deployment reads that count as settled. */
const STREAK = 3;
const READ_PAUSE_MS = 5000;
const MAX_READS = 15;

export const describeDeployment = (deployment) =>
  deployment
    ? `${deployment.id} (${deployment.versions
        .map(({ version_id, percentage }) => `${version_id} ${percentage}%`)
        .join(', ')})`
    : 'never read';

export function createRecovery({
  cf,
  worker,
  sleep,
  now,
  record,
  servingOnly,
  sameVersions,
  checkRecovery,
  windowMs,
  lastObserved,
  receipt,
  isAncestor,
}) {
  // Asked right before a rollback write; refuses when no receipt is wired in.
  const rollbackGuard = rollbackFloorGuard({ cf, worker, receipt, isAncestor });
  /** A deployment read that stays the same on consecutive reads. */
  const steadyRead = async (limits) => {
    const pause = boundedSleep(sleep, limits);
    let last;
    let streak = 0;
    for (let attempt = 1; attempt <= MAX_READS; attempt += 1) {
      const current = await cf.deployment(worker, { limits });
      streak =
        last && sameVersions(current.versions, last.versions) ? streak + 1 : 1;
      last = current;
      if (streak >= STREAK) return current;
      await pause(READ_PAUSE_MS);
    }
    throw new Error('deployment did not settle');
  };

  const settle = async (versions, what, limits) => {
    const pause = boundedSleep(sleep, limits);
    let streak = 0;
    for (let attempt = 1; attempt <= MAX_READS; attempt += 1) {
      const current = await cf.deployment(worker, { limits });
      streak = sameVersions(current.versions, versions) ? streak + 1 : 0;
      if (streak >= STREAK) return;
      await pause(READ_PAUSE_MS);
    }
    throw new Error(`${what} did not settle`);
  };

  /**
   * Read until the active deployment is no longer `baselineId`: the write we
   * are waiting for, or another writer's. Null when it never changes.
   */
  const awaitChange = async (baselineId, limits) => {
    const pause = boundedSleep(sleep, limits);
    for (let attempt = 1; attempt <= MAX_READS; attempt += 1) {
      const current = await cf.deployment(worker, { limits });
      if (current.id !== baselineId) return current;
      if (attempt < MAX_READS) await pause(READ_PAUSE_MS);
    }
    return null;
  };

  /** Record that a write may have landed although no read has shown it. */
  const unconfirmed = (operation, current, reason, id) => {
    record('restore-not-needed', { deployment: current.id, reason });
    record('write-unconfirmed', {
      operation,
      reason,
      ...(id && { id }),
      lastDeployment: current.id,
    });
  };

  /**
   * Restore serving alone when the active deployment is still `ours`.
   * `knownId` is the provider ID of our write; `ambiguous` means the write
   * may have landed without returning one.
   */
  const restoreServing = async (
    reason,
    ours,
    limits,
    { operation, knownId, ambiguous = false } = {}
  ) => {
    let current = await steadyRead(limits);
    if (
      sameVersions(current.versions, servingOnly()) &&
      current.id !== knownId &&
      (knownId || ambiguous)
    ) {
      const changed = await awaitChange(current.id, limits);
      if (!changed) {
        unconfirmed(operation, current, reason, knownId);
        return;
      }
      current = changed;
    }
    if (sameVersions(current.versions, servingOnly())) {
      record('restore-not-needed', { deployment: current.id, reason });
      return;
    }
    if (!sameVersions(current.versions, ours)) {
      record('restore-skipped', {
        reason: 'deployment changed by another writer',
        current: current.id,
      });
      return;
    }
    // Only the post-assign rollback restores over traffic the candidate took.
    if (operation === 'assign') await rollbackGuard();
    await checkRecovery?.();
    // The guard's reads take many round-trips: read once more, and leave a
    // deployment that changed meanwhile to its writer.
    const again =
      operation === 'assign'
        ? await cf.deployment(worker, { limits })
        : current;
    if (again.id !== current.id || !sameVersions(again.versions, ours)) {
      record('restore-skipped', {
        reason: 'deployment changed while the rollback guard read',
        current: again.id,
      });
      return;
    }
    const restored = await cf.deploy(
      worker,
      servingOnly(),
      `${reason}; restore ${servingOnly()[0].version_id}`,
      undefined,
      limits
    );
    await settle(servingOnly(), 'restored serving deployment', limits);
    record('restored', { deployment: restored.id, reason });
  };

  /**
   * Run `task(limits)` inside a fresh recovery window. A failure is recorded
   * with the last observed deployment and rethrown with it in the message.
   */
  const recover = async (phase, task) => {
    const limits = openWindow(`${phase} recovery`, windowMs, now);
    try {
      return await task(limits);
    } catch (error) {
      const stage = describeDeployment(lastObserved());
      record('restore-failed', {
        phase,
        message: error.message,
        lastDeployment: lastObserved() ?? null,
      });
      throw new Error(
        `${phase} recovery failed: ${error.message}; last observed deployment ${stage}`,
        { cause: error }
      );
    }
  };

  return {
    steadyRead,
    settle,
    awaitChange,
    unconfirmed,
    restoreServing,
    recover,
    rollbackGuard,
  };
}
