// The wave-1 side of the GH-446 rollback floor (rollback-floor-guard.mjs).
// The pre-image is the single version the recorded rollback deployment serves
// at 100%, and its source is the serving SHA the preflight proved. Ancestry
// comes from GitHub's compare, as the supersede check reads it.
//
// Production runs `preflight` and `upload` as separate steps, and `upload`
// holds the deploy credential only: the read-only topology token and the
// GitHub token are absent there by design (wave1-native-production-inputs).
// So the read-only preflight asks the guard and records its verdict, bound
// to the rollback version id, the pre-image source, the release SHA and the
// run attempt. A later restore only consults that record: a missing,
// mismatched or refused verdict refuses, and no restore re-reads with a
// credential it does not hold.
import assert from 'node:assert/strict';
import {
  assertRollbackAllowed,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import { boundedJson } from './wave1-native-publish.mjs';
import {
  servingVersionId,
  sourceRelation,
} from './wave1-production-supersede.mjs';

/** `token` is the read-only topology credential; `fetcher` is unbounded. */
export function wave1RollbackGuard(env, record, fetcher, token, script) {
  const readVersion = async (id) => {
    const response = await boundedJson(
      `${script}/versions/${id}`,
      token,
      fetcher
    );
    assert.equal(response.success, true, 'Version detail read failed');
    return response.result;
  };
  return () =>
    assertRollbackAllowed({
      sourceSha: record.servingSha,
      versionId: servingVersionId(record.rollback),
      isDescendant: async (base, head) =>
        ['ahead', 'identical'].includes(
          await sourceRelation({ env, base, head, fetcher })
        ),
      readVersion,
    });
}

/** What a recorded verdict must match to apply to this restore. */
function verdictBinding(env, record) {
  return {
    versionId: servingVersionId(record.rollback),
    sourceSha: record.servingSha ?? null,
    sha: record.sha ?? null,
    runId: env.GITHUB_RUN_ID ?? null,
    runAttempt: env.GITHUB_RUN_ATTEMPT ?? null,
  };
}

/**
 * Asks the guard in the read-only preflight and records its verdict in
 * `record.rollbackFloor`. Never throws: a refusal or an unreadable input is
 * recorded as `allowed: false` and only refuses a later rollback; it never
 * blocks a release.
 */
export async function recordVerdict(env, record, fetcher, token, script) {
  const binding = verdictBinding(env, record);
  try {
    await wave1RollbackGuard(env, record, fetcher, token, script)();
    record.rollbackFloor = { ...binding, allowed: true };
  } catch (error) {
    record.rollbackFloor = {
      ...binding,
      allowed: false,
      reason:
        error instanceof RollbackRefusedError
          ? error.reason
          : 'the pre-image could not be read',
    };
  }
  return record.rollbackFloor;
}

/**
 * The restore-time guard: it allows only a recorded `allowed: true` verdict
 * whose every bound field equals this run's rollback target. It reads
 * nothing, so it needs no credential.
 */
export function recordedGuard(env, record) {
  return async () => {
    const verdict = record.rollbackFloor;
    if (!verdict || typeof verdict !== 'object')
      throw new RollbackRefusedError(
        'no preflight rollback verdict was recorded'
      );
    const binding = verdictBinding(env, record);
    for (const [key, value] of Object.entries(binding))
      if (value === null || value === undefined || verdict[key] !== value)
        throw new RollbackRefusedError(
          `the recorded rollback verdict does not match this run's ${key}`
        );
    if (verdict.allowed !== true)
      throw new RollbackRefusedError(
        typeof verdict.reason === 'string' && verdict.reason
          ? verdict.reason
          : 'the preflight refused this rollback'
      );
  };
}
