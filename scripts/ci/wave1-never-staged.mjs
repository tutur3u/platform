// Never-staged reconciliation for wave-1 production publication. A version
// upload whose post-upload module listing could not be read stops before the
// stage write (`module-compare-failed`, rollback none). That candidate never
// received traffic, but it stays in the Worker's version inventory, newer than
// the serving version, so every later attempt would refuse it as an
// unexplained inactive version. This module proves from the provider's own
// deployment listing that the candidate was never staged: no deployment
// (active or historical) names it, and the active deployment is still exactly
// the recorded rollback split. Only then is the attempt reconciled as
// `uploaded_never_staged`, which recovery and candidate qualification treat
// like a confirmed restore for retry purposes. A module mismatch never
// qualifies: its uploaded content was proven wrong.
import assert from 'node:assert/strict';
import {
  canonicalDeploymentId,
  sameSplit,
  splitOf,
  UUID_PATTERN,
} from './wave1-production-deployments.mjs';

export const NEVER_STAGED_STATE = 'uploaded_never_staged';

/**
 * True for a receipt that may be reconciled as never staged: the module
 * listing read failed (not a mismatch) after a version-only upload, so no
 * stage write was attempted.
 */
export function isNeverStagedCandidate(record) {
  return (
    record?.state === 'module-compare-failed' &&
    record.moduleCompare?.state === 'failed' &&
    typeof record.versionId === 'string' &&
    UUID_PATTERN.test(record.versionId) &&
    Array.isArray(record.rollback?.versions) &&
    record.rollback.versions.length > 0
  );
}

/**
 * True for a receipt reconciled, or reconcilable, as never staged. Either way
 * the caller must prove it again from a current deployment listing.
 */
export function isNeverStagedReceipt(record) {
  if (record?.state !== NEVER_STAGED_STATE)
    return isNeverStagedCandidate(record);
  return (
    record.neverStaged?.state === 'proven' &&
    isNeverStagedCandidate({ ...record, state: record.neverStaged.interrupted })
  );
}

/**
 * Proves from a provider deployment listing (newest first) that `versionId`
 * never received traffic and that `rollback` still serves. Throws when the
 * candidate appears in any listed deployment or the active split moved.
 * Returns names-only evidence for the receipt.
 */
export function assertNeverStaged({ deployments, versionId, rollback }) {
  assert.match(versionId ?? '', UUID_PATTERN, 'Never-staged candidate id');
  const candidate = canonicalDeploymentId(versionId);
  const active = assertNeverStagedEvidence({
    deployments,
    isCandidate: (id) => canonicalDeploymentId(id) === candidate,
    matchesRollback: (split) => sameSplit(split, rollback?.versions),
  });
  return {
    candidateVersionId: candidate,
    activeDeploymentId: deployments[0].id ?? null,
    activeVersionIds: active.map(({ version_id }) =>
      canonicalDeploymentId(version_id)
    ),
    deploymentsChecked: deployments.length,
  };
}

export function assertNeverStagedEvidence({
  deployments,
  isCandidate,
  matchesRollback,
}) {
  assert.ok(
    Array.isArray(deployments) && deployments.length > 0,
    'Never-staged evidence needs the deployment listing'
  );
  for (const deployment of deployments) {
    assert.ok(
      Array.isArray(deployment?.versions) && deployment.versions.length > 0,
      'Malformed deployment in never-staged evidence'
    );
    assert.ok(
      !deployment.versions.some((entry) => isCandidate(entry?.version_id)),
      'Candidate version appears in a deployment; it was staged, owner reconciliation required'
    );
  }
  const active = splitOf(deployments[0].versions);
  assert.equal(
    active.reduce((sum, { percentage }) => sum + percentage, 0),
    100,
    'Active deployment does not total 100%'
  );
  assert.ok(
    matchesRollback(active),
    'Active deployment is not the recorded rollback split; owner reconciliation required'
  );
  return active;
}

/**
 * Reconciles a `module-compare-failed` receipt as `uploaded_never_staged`
 * after proving it from `deployments`. Leaves the receipt state unchanged and
 * records the refusal when the proof fails.
 */
export function reconcileNeverStaged({ record, deployments, now = Date.now }) {
  assert.ok(isNeverStagedCandidate(record), 'Receipt is not never-staged');
  try {
    const evidence = assertNeverStaged({
      deployments,
      versionId: record.versionId,
      rollback: record.rollback,
    });
    record.neverStaged = {
      state: 'proven',
      interrupted: record.state,
      checkedAt: now(),
      ...evidence,
    };
    record.state = NEVER_STAGED_STATE;
    return record;
  } catch (error) {
    record.neverStaged = {
      state: 'refused',
      interrupted: record.state,
      checkedAt: now(),
      error: error instanceof Error ? error.message : 'unknown evidence error',
    };
    throw error;
  }
}
