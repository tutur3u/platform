// The wave-1 rollback write, shared by the health gate and recovery. Every
// restore that would move traffic back to the recorded serving deployment
// first asks the GH-446 rollback floor guard (rollback-floor-guard.mjs). Only
// a restore over this attempt's own 0% stage skips the guard: no traffic has
// moved, so it unstages rather than rolls back.
import assert from 'node:assert/strict';
import { refuseUnguardedRollback } from './rollback-floor-guard.mjs';
import { guardedDeploy, sameSplit } from './wave1-production-deployments.mjs';

/**
 * A `beforeWrite` hook for a restore: it asks `rollbackGuard` unless the
 * active split is exactly `stage`. Any other split, an unknown one included,
 * asks the guard, and a refusal stops the write.
 */
export function guardTrafficRestore(rollbackGuard, stage) {
  return async (active) => {
    if (!sameSplit(active, stage)) await rollbackGuard();
  };
}

/**
 * The splits an attempt with `versionId` may have left active: staged at 0%
 * beside the serving split, or switched to 100%.
 */
export function attemptSplits(record) {
  const serving = (record.rollback?.versions ?? []).map(
    ({ version_id, percentage }) => ({ version_id, percentage })
  );
  return [
    [...serving, { version_id: record.versionId, percentage: 0 }],
    [{ version_id: record.versionId, percentage: 100 }],
  ];
}

/**
 * Restores the recorded rollback deployment, but only over a split this
 * attempt wrote; another writer's deployment raises
 * ConcurrentDeploymentError and nothing is written. A restore that moves
 * traffic back asks `rollbackGuard` first; a refusal writes nothing.
 */
export async function restoreRollback({
  script,
  token,
  record,
  request,
  sleep,
  rollbackGuard = refuseUnguardedRollback,
}) {
  assert.ok(
    Array.isArray(record.rollback?.versions) &&
      record.rollback.versions.length > 0,
    'No recorded rollback deployment'
  );
  const owned = attemptSplits(record);
  return guardedDeploy({
    script,
    token,
    request,
    versions: record.rollback.versions,
    owned,
    why: 'Rolling back',
    sleep,
    beforeWrite: guardTrafficRestore(rollbackGuard, owned[0]),
  });
}
