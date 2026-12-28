// Recovery for an upload step that stopped before it finished: a timeout,
// a cancellation or a crash can leave the new version staged at 0% or
// serving 100% with no rollback. The workflow's recovery step runs this with
// the upload step's own deploy credential when the upload step failed or was
// cancelled. It restores the recorded rollback deployment only over a split
// this attempt wrote; another writer's deployment is recorded and left alone.
// A `module-compare-failed` receipt (the module listing could not be read
// after a version-only upload) wrote no deployment: recovery writes nothing
// and, when the provider's deployment listing proves the candidate was never
// staged, reconciles it as `uploaded_never_staged` so the next attempt can
// qualify it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { boundedJson } from './wave1-native-publish.mjs';
import {
  assertWave1ReleaseRef,
  wave1EffectFence,
} from './wave1-independent-publication.mjs';
import { readAllDeployments } from './wave1-native-production-guards.mjs';
import {
  isNeverStagedCandidate,
  reconcileNeverStaged,
} from './wave1-never-staged.mjs';
import {
  RollbackRefusedError,
  refuseRollback,
} from './rollback-floor-guard.mjs';
import { ConcurrentDeploymentError } from './wave1-production-deployments.mjs';
import { restoreRollback } from './wave1-production-rollback.mjs';

// GH-446 (Desk e E195(3)): recovery holds only the deploy credential, so it
// cannot prove the rollback floor. It still unstages this attempt's own 0%
// stage, but refuses every restore that would move traffic back.
export const RECOVERY_REFUSAL =
  'recovery holds only the deploy credential and cannot prove the rollback floor';

// Receipt states in which this attempt may have left its own deployment.
// `uploaded-version` covers an interruption during the module compare or the
// stage write: the guard writes nothing when serving is still active.
export const RECOVERABLE_STATES = new Set([
  'uploaded-version',
  'staged',
  'switched',
  'rolling-back',
]);

export async function recoverPublication({
  app,
  sha,
  env,
  accountId,
  fetcher = fetch,
  sleep,
}) {
  assertWave1ReleaseRef(env, sha);
  assert.equal(env.PUBLICATION_ENVIRONMENT, `wave1-${app}-production`);
  assert.equal(env.GITHUB_SHA, sha);
  const token = env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  assert.ok(token, 'Missing named production credential');
  assert.ok(
    !env.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN &&
      !env.GITHUB_TOKEN &&
      !env.GH_TOKEN &&
      !env.CLOUDFLARE_API_TOKEN &&
      !env.CLOUDFLARE_STAGING_API_TOKEN,
    'Recovery holds only the deploy credential'
  );
  const path = resolve(env.RUNNER_TEMP, `${app}-production-publication.json`);
  if (!existsSync(path)) return { state: 'no-receipt' };
  const record = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(record.app, app);
  assert.equal(record.sha, sha);
  assert.equal(record.runId, env.GITHUB_RUN_ID);
  assert.equal(record.runAttempt, env.GITHUB_RUN_ATTEMPT);
  const save = () =>
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
    });
  if (isNeverStagedCandidate(record)) {
    const script = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${record.worker}`;
    // Read-only: the listing proves the candidate never reached a deployment.
    try {
      const deployments = await readAllDeployments({
        script,
        token,
        fetchJson: (url, credential) => boundedJson(url, credential, fetcher),
      });
      reconcileNeverStaged({ record, deployments });
    } catch (error) {
      record.neverStaged ??= {
        state: 'refused',
        interrupted: record.state,
        error: error instanceof Error ? error.message : 'unknown read error',
      };
      save();
      throw new Error(
        `Recovery could not prove the module-compare-failed candidate was never staged (${record.neverStaged.error}); receipt left unchanged, nothing was written`
      );
    }
    save();
    return record;
  }
  if (!RECOVERABLE_STATES.has(record.state)) return record;
  const beforeRollback = wave1EffectFence(env, sha, { recovery: true });
  const interrupted = record.state;
  const script = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${record.worker}`;
  try {
    const result = await restoreRollback({
      script,
      token,
      record,
      request: async (url, credential, body) => {
        if (body !== undefined) await beforeRollback?.();
        return boundedJson(url, credential, fetcher, body);
      },
      sleep,
      rollbackGuard: refuseRollback(RECOVERY_REFUSAL),
    });
    record.state = 'rolled-back';
    record.rollbackResult = {
      state: 'restored',
      deploymentId: record.rollback.id,
      by: 'recovery',
      interrupted,
      result,
    };
    // Recovery confirms the restored split by readback but runs no public
    // re-probe; the health gate's own rollback re-probes.
    record.rollbackHealth = { probed: false, by: 'recovery' };
    save();
    return record;
  } catch (error) {
    if (error instanceof RollbackRefusedError) {
      record.state = 'rollback-refused';
      record.rollbackResult = {
        state: 'refused',
        by: 'recovery',
        interrupted,
        reason: error.reason,
      };
      save();
      throw new Error(
        `Recovery after an interrupted ${interrupted} upload: ${error.message}`
      );
    }
    if (error instanceof ConcurrentDeploymentError) {
      record.state = 'concurrent-change';
      record.concurrent = { active: error.active, interrupted };
      save();
      throw new Error(
        `Recovery after an interrupted ${interrupted} upload found another writer's deployment; nothing was written`
      );
    }
    record.state = 'uncertain';
    record.rollbackResult = {
      state: 'failed',
      by: 'recovery',
      interrupted,
      error: error instanceof Error ? error.message : 'unknown recovery error',
    };
    save();
    throw new Error(
      `Recovery after an interrupted ${interrupted} upload FAILED; receipt marked uncertain, owner must restore deployment ${record.rollback?.id}`
    );
  }
}
