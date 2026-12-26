import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorCategory } from './web-vinext-hosted-log.mjs';
import { ghCli } from './web-vinext-sealed-provenance.mjs';
import { VINEXT_FAMILIES } from './web-vinext-hosted-provider.mjs';
import { operatorBaselineRestoreSha } from './web-vinext-hosted-operator-baseline.mjs';
import { refuseUnguardedRollback } from './rollback-floor-guard.mjs';

const REPO = 'tutur3u/platform';
const PATH = '.github/workflows/web-vinext-families-publish.yaml';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const RUN = /^[1-9]\d{0,19}$/u;
// Each family restore also occupies one place in this workflow's history.
const RECENT_RUNS = 40;
const UNTRUSTED_RUN = 'Untrusted Web publish run';
const NO_RECEIPT = 'Expected one available publish receipt';
const DIGEST_CHANGED = 'Publish receipt artifact digest changed';
const RUN_DIFFERS = 'Publish receipt run differs';
// Fixed receipt-read failures that are safe to name in a log line.
const RECEIPT_FAILURES = new Set([
  UNTRUSTED_RUN,
  NO_RECEIPT,
  DIGEST_CHANGED,
  RUN_DIFFERS,
]);

export function rollbackInput(env) {
  const runId = env.VINEXT_ROLLBACK_RUN_ID;
  const family = env.VINEXT_FAMILIES;
  assert.match(runId ?? '', RUN);
  assert.ok(
    VINEXT_FAMILIES.includes(family),
    'Rollback requires a single known Web family'
  );
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.ok(
    env.VINEXT_INDEPENDENT_RELEASE !== 'true' &&
      !env.VINEXT_SOURCE_SHA &&
      !env.VINEXT_PRODUCTION_SHA &&
      !env.VINEXT_SEAL_RUN_ID,
    'Rollback accepts only a family and a completed publish run ID'
  );
  return { runId, family };
}

export function rollbackPlan(receipt, { family, runId }) {
  assert.equal(
    String(receipt.runIdentity),
    runId,
    'Publish receipt run differs'
  );
  assert.match(receipt.sha ?? '', SHA);
  assert.ok(
    receipt.verifiedAt && !receipt.failed,
    'Publish receipt has no successful rollout'
  );
  const leg = receipt.families?.[family];
  assert.equal(leg?.status, 'live', 'The run did not change this family');
  for (const id of [
    leg.preimage?.version,
    leg.promoteDeployment,
    leg.candidateVersion,
  ])
    assert.match(id ?? '', UUID);
  assert.notEqual(leg.preimage.version, leg.candidateVersion);
  if (leg.preimage.operatorBaselineSha !== undefined)
    assert.match(leg.preimage.operatorBaselineSha, SHA);
  return {
    family,
    runId,
    releasedSha: receipt.sha,
    priorVersion: leg.preimage.version,
    activeDeployment: leg.promoteDeployment,
    activeVersion: leg.candidateVersion,
    ...(leg.preimage.operatorBaselineSha !== undefined && {
      priorOperatorBaselineSha: leg.preimage.operatorBaselineSha,
    }),
  };
}

function unpack(bytes, runnerTemp) {
  const folder = mkdtempSync(join(runnerTemp, 'vinext-rollback-'));
  const file = join(folder, 'receipt.zip');
  try {
    writeFileSync(file, bytes, { mode: 0o600 });
    return JSON.parse(
      execFileSync('unzip', ['-p', file, 'vinext-publish-receipt.json'], {
        encoding: 'utf8',
        maxBuffer: 128 * 1024,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function loadRollbackPlan(input, runnerTemp, gh = ghCli) {
  const endpoint = `repos/${REPO}/actions/runs/${input.runId}`;
  const run = gh(['api', endpoint]);
  assert.ok(
    String(run.id) === input.runId &&
      trustedPublishRun(run) &&
      run.conclusion === 'success' &&
      run.run_attempt === 1,
    'Rollback requires a successful trusted Web publish run'
  );
  return rollbackPlan(readPublishReceipt(run, runnerTemp, gh), input);
}

/** True when a run is this repository's Web publish workflow on main. */
export function trustedPublishRun(run) {
  return (
    RUN.test(String(run?.id)) &&
    run.repository?.full_name === REPO &&
    run.head_repository?.full_name === REPO &&
    [PATH, `${PATH}@refs/heads/main`].includes(run.path) &&
    run.head_branch === 'main' &&
    ['workflow_dispatch', 'workflow_run'].includes(run.event) &&
    run.status === 'completed'
  );
}

/** Downloads a trusted run's publish receipt and checks its artifact digest. */
export function readPublishReceipt(run, runnerTemp, gh = ghCli) {
  assert.ok(trustedPublishRun(run), UNTRUSTED_RUN);
  const endpoint = `repos/${REPO}/actions/runs/${run.id}`;
  const { artifacts } = gh([
    'api',
    `${endpoint}/artifacts?name=web-vinext-publish-receipt`,
  ]);
  assert.equal(artifacts?.length, 1, NO_RECEIPT);
  const [artifact] = artifacts;
  assert.ok(
    artifact.name === 'web-vinext-publish-receipt' && artifact.expired === false
  );
  assert.match(String(artifact.id), RUN);
  assert.ok(
    Number.isSafeInteger(artifact.size_in_bytes) &&
      artifact.size_in_bytes < 128 * 1024
  );
  assert.match(artifact.digest ?? '', /^sha256:[a-f0-9]{64}$/u);
  const bytes = gh(
    ['api', `repos/${REPO}/actions/artifacts/${artifact.id}/zip`],
    { raw: true }
  );
  assert.equal(
    `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    artifact.digest,
    DIGEST_CHANGED
  );
  const receipt = unpack(bytes, runnerTemp);
  assert.equal(String(receipt.runIdentity), String(run.id), RUN_DIFFERS);
  return receipt;
}

/**
 * The operator rollback. The GH-446 floor guard (GH-1656) must allow the
 * prior version before anything is armed or written; a refusal records
 * `refused` and throws, leaving the released version serving.
 */
export async function restoreWebVersion(
  plan,
  provider,
  record,
  checkMounts,
  rollbackGuard = refuseUnguardedRollback
) {
  const active = await provider.active(plan.family);
  assert.equal(
    active.id,
    plan.activeDeployment,
    'Current rollout changed after the selected publish'
  );
  assert.deepEqual(active.versions, [
    { version_id: plan.activeVersion, percentage: 100 },
  ]);
  assert.equal(
    await provider.versionIdentity(plan.family, plan.activeVersion),
    plan.releasedSha
  );
  // A listed operator edit has no build annotations: its receipt names it.
  const restoredSha = plan.priorOperatorBaselineSha
    ? operatorBaselineRestoreSha(
        plan.family,
        await provider.version(plan.family, plan.priorVersion),
        plan.priorOperatorBaselineSha
      )
    : await provider.versionIdentity(plan.family, plan.priorVersion);
  try {
    await rollbackGuard({
      family: plan.family,
      sourceSha: restoredSha,
      versionId: plan.priorVersion,
    });
  } catch (error) {
    record({ ...plan, restoredSha, status: 'refused', reason: error.message });
    throw error;
  }
  const target = { family: plan.family, seal: { sha: restoredSha } };
  const shares = { [plan.priorVersion]: 100 };
  const mark = `hosted vinext rollback ${plan.runId} ${plan.family} ${plan.releasedSha}`;
  if (checkMounts) {
    await checkMounts({
      sha: restoredSha,
      version: await provider.version(plan.family, plan.priorVersion),
    });
  }
  record({ ...plan, restoredSha, status: 'armed' });
  const restored = await provider.assign(target, active, shares, mark, {
    rollback: true,
    onAccepted: (restoredDeployment) =>
      record({ ...plan, restoredSha, restoredDeployment, status: 'accepted' }),
  });
  await provider.smoke(target, plan.releasedSha);
  const verified = await provider.active(plan.family);
  assert.equal(verified.id, restored.id, 'Another deployment moved traffic');
  assert.deepEqual(verified.versions, [
    { version_id: plan.priorVersion, percentage: 100 },
  ]);
  record({
    ...plan,
    restoredSha,
    restoredDeployment: restored.id,
    status: 'verified',
  });
}

/** Failed publish receipts from this workflow's recent completed runs on main. */
export function loadFailedPublishReceipts({
  runnerTemp,
  currentRunId,
  gh = ghCli,
}) {
  const { workflow_runs: runs } = gh([
    'api',
    `repos/${REPO}/actions/workflows/${PATH.split('/').at(-1)}/runs?branch=main&status=completed&per_page=${RECENT_RUNS}`,
  ]);
  const receipts = [];
  for (const run of (runs ?? []).slice(0, RECENT_RUNS)) {
    if (
      String(run.id) === String(currentRunId) ||
      !trustedPublishRun(run) ||
      run.conclusion !== 'failure' ||
      run.run_attempt !== 1
    )
      continue;
    try {
      const receipt = readPublishReceipt(run, runnerTemp, gh);
      if (receipt.failed === true) receipts.push(receipt);
    } catch (error) {
      // A run without a readable receipt proves nothing and is skipped.
      console.warn(
        `Vinext publish receipt of run ${run.id} unavailable (${errorCategory(error, RECEIPT_FAILURES)})`
      );
    }
  }
  return receipts;
}

/** Loads the receipts once, on first use, for every family of a run. */
export function onceReceipts(load) {
  let pending;
  return () => (pending ??= Promise.resolve().then(load));
}
