// Recovery for serving-worker publication (serving-workers.mjs).
//
// Every recovery (unstage after the smoke, rollback after a failed assign)
// runs inside its own window (serving-workers-deadline.mjs), opened when the
// recovery starts, so a stage or smoke that used its whole window never
// shortens the time reserved for restoring the serving version. A recovery
// that cannot finish inside its window fails loudly with the last
// deployment it observed, so an operator knows whether a stage is left.
import { boundedSleep, openWindow } from './serving-workers-deadline.mjs';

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
}) {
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

  /** Restore serving alone when the active deployment is still `ours`. */
  const restoreServing = async (reason, ours, limits) => {
    const current = await steadyRead(limits);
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
    await checkRecovery?.();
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

  return { steadyRead, settle, restoreServing, recover };
}
