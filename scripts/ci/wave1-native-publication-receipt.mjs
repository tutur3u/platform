import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isNeverStagedReceipt,
  NEVER_STAGED_STATE,
} from './wave1-never-staged.mjs';
import { releaseRecipes } from './wave1-native-profile.mjs';
import {
  canonicalDeploymentId,
  sameSplit,
  UUID_PATTERN,
} from './wave1-production-deployments.mjs';

const sourceSha = /^[a-f0-9]{40}$/u;
export const fingerprintPattern = /^[a-f0-9]{64}$/u;
const runCoordinate = /^[1-9][0-9]{0,15}$/u;

// The serving split was confirmed restored or never changed.
export const restoredStates = new Set([
  'module-compare-failed',
  'module-mismatch',
  NEVER_STAGED_STATE,
  'stage-failed',
  'smoke-failed',
  'switch-failed',
  'rolled-back',
]);
// A restore that the rollback floor guard refused, or one that could not be
// confirmed, needs a reviewed resolution before the app publishes again. Its
// receipt keeps the proofs that resolution binds: the candidate, the recorded
// rollback split and the SHA that split served.
export const reconcilableStates = new Set(['rollback-refused', 'uncertain']);
const states = new Set([
  ...restoredStates,
  'accepted-private',
  'concurrent-change',
  'healthy',
  'pending',
  'preflight',
  'refused-before-upload',
  'rollback-refused',
  'rolling-back',
  'staged',
  'superseded',
  'switched',
  'uncertain',
  'uploaded',
  'uploaded-version',
]);

const matches = (value, pattern) =>
  typeof value === 'string' && pattern.test(value);

export const isMinimizedReceipt = (receipt) => receipt?.schema === 2;

function fingerprint(receipt, kind, value) {
  // Scope equality proofs to one run and attempt. Only validated provider
  // IDs and the normalized traffic split are inputs.
  return createHash('sha256')
    .update(
      JSON.stringify([
        'wave1-native-publication-v2',
        receipt.app,
        receipt.worker,
        receipt.sha,
        receipt.runId,
        receipt.runAttempt,
        kind,
        value,
      ])
    )
    .digest('hex');
}

function versionFingerprint(receipt, id) {
  if (matches(id, UUID_PATTERN))
    return fingerprint(receipt, 'version', canonicalDeploymentId(id));
}

export function receiptVersionKey(receipt, id) {
  return isMinimizedReceipt(receipt)
    ? versionFingerprint(receipt, id)
    : canonicalDeploymentId(id);
}

export function receiptHasModuleParity(receipt) {
  if (isMinimizedReceipt(receipt)) return receipt.moduleProof === 'matched';
  return (
    receipt.moduleCompare?.state === 'match' &&
    Array.isArray(receipt.moduleCompare.onlySealed) &&
    receipt.moduleCompare.onlySealed.length === 0 &&
    Array.isArray(receipt.moduleCompare.onlyUploaded) &&
    receipt.moduleCompare.onlyUploaded.length === 0 &&
    Array.isArray(receipt.moduleCompare.duplicates) &&
    receipt.moduleCompare.duplicates.length === 0
  );
}

export function receiptWasNeverStaged(receipt) {
  if (!isMinimizedReceipt(receipt)) return isNeverStagedReceipt(receipt);
  return (
    receipt.moduleProof === 'never-staged' &&
    ['module-compare-failed', NEVER_STAGED_STATE].includes(receipt.state)
  );
}

function splitFingerprint(receipt, versions) {
  if (
    !Array.isArray(versions) ||
    versions.length === 0 ||
    !versions.every(
      (entry) =>
        matches(entry?.version_id, UUID_PATTERN) &&
        Number.isFinite(entry.percentage) &&
        entry.percentage > 0
    )
  )
    return;
  const split = versions
    .map(({ version_id, percentage }) => [
      canonicalDeploymentId(version_id),
      percentage,
    ])
    .sort();
  return fingerprint(receipt, 'split', split);
}

export function receiptMatchesSplit(receipt, versions) {
  if (!isMinimizedReceipt(receipt))
    return sameSplit(receipt.rollback?.versions, versions);
  const expected = splitFingerprint(receipt, versions);
  return (
    expected !== undefined && receipt.rollbackSplitFingerprint === expected
  );
}

export function noWriteRollbackFingerprint(receipt, rollback) {
  if (
    !matches(rollback?.id, UUID_PATTERN) ||
    !Array.isArray(rollback.versions) ||
    rollback.versions.length !== 1
  )
    return;
  const [entry] = rollback.versions;
  // Reviewed no-write resolutions bind an exact single-version 100% split.
  if (
    !matches(entry?.version_id, UUID_PATTERN) ||
    entry.percentage !== 100 ||
    Object.keys(entry).length !== 2
  )
    return;
  return fingerprint(receipt, 'no-write-rollback', [
    canonicalDeploymentId(rollback.id),
    canonicalDeploymentId(entry.version_id),
  ]);
}

export function minimizePublicationReceipt(record) {
  assert.ok(
    record?.schema === 1,
    'Unsupported local publication receipt schema'
  );
  const { app, worker, sha, runId, runAttempt, digest } = record;
  assert.ok(
    typeof app === 'string' &&
      Object.hasOwn(releaseRecipes, app) &&
      worker === releaseRecipes[app].cf.productionWorker &&
      matches(sha, sourceSha) &&
      matches(runId, runCoordinate) &&
      matches(runAttempt, runCoordinate),
    'Invalid publication receipt identity'
  );

  const state = states.has(record.state) ? record.state : 'unknown';
  const receipt = { schema: 2, app, worker, sha, runId, runAttempt, state };
  const restored = restoredStates.has(state);
  const reconcilable = reconcilableStates.has(state);
  if (
    state === 'accepted-private' ||
    restored ||
    state === 'pending' ||
    (reconcilable && matches(digest, fingerprintPattern))
  ) {
    assert.ok(
      matches(digest, fingerprintPattern),
      'Invalid publication digest'
    );
    receipt.digest = digest;
  }
  if (state === 'accepted-private' || restored)
    receipt.versionFingerprint = versionFingerprint(receipt, record.versionId);
  if (reconcilable && matches(record.versionId, UUID_PATTERN))
    receipt.versionFingerprint = versionFingerprint(receipt, record.versionId);
  if (reconcilable) {
    const split = splitFingerprint(receipt, record.rollback?.versions);
    if (split !== undefined) receipt.rollbackSplitFingerprint = split;
    if (matches(record.servingSha, sourceSha))
      receipt.servingSha = record.servingSha;
  }
  if (state === 'pending' || state === 'superseded')
    receipt.versionRecorded = Object.hasOwn(record, 'versionId');
  if (state === 'pending' && !receipt.versionRecorded)
    receipt.rollbackFingerprint = noWriteRollbackFingerprint(
      receipt,
      record.rollback
    );
  if (restored) {
    receipt.rollbackSplitFingerprint = splitFingerprint(
      receipt,
      record.rollback?.versions
    );
    if (matches(record.servingSha, sourceSha))
      receipt.servingSha = record.servingSha;
    if (receiptWasNeverStaged(record)) receipt.moduleProof = 'never-staged';
    else if (receiptHasModuleParity(record)) receipt.moduleProof = 'matched';
    if (record.inactiveCandidateIds !== undefined) {
      assert.ok(
        Array.isArray(record.inactiveCandidateIds) &&
          record.inactiveCandidateIds.length < 100 &&
          record.inactiveCandidateIds.every((id) => matches(id, UUID_PATTERN)),
        'Invalid inactive candidate receipt evidence'
      );
      if (record.inactiveCandidateIds.length > 0)
        receipt.inactiveCandidateFingerprints = record.inactiveCandidateIds.map(
          (id) => versionFingerprint(receipt, id)
        );
    }
  }
  return receipt;
}

export function writePublicationArtifact({ app, sha, env }) {
  assert.ok(
    typeof app === 'string' &&
      Object.hasOwn(releaseRecipes, app) &&
      matches(sha, sourceSha),
    'Invalid publication artifact arguments'
  );
  const name = `${app}-production-publication.json`;
  const localPath = resolve(env.RUNNER_TEMP, name);
  if (!existsSync(localPath)) return;
  const record = JSON.parse(readFileSync(localPath, 'utf8'));
  assert.ok(
    record?.app === app &&
      record.sha === sha &&
      record.runId === env.GITHUB_RUN_ID &&
      record.runAttempt === env.GITHUB_RUN_ATTEMPT,
    'Publication receipt does not match this run'
  );
  const receipt = minimizePublicationReceipt(record);
  const directory = resolve(env.RUNNER_TEMP, 'wave1-publication-evidence');
  mkdirSync(directory, { mode: 0o700, recursive: true });
  writeFileSync(
    resolve(directory, name),
    `${JSON.stringify(receipt, null, 2)}\n`,
    {
      flag: 'wx',
      mode: 0o600,
    }
  );
  appendFileSync(env.GITHUB_OUTPUT, 'available=true\n');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const [, , app, sha] = process.argv;
    writePublicationArtifact({ app, sha, env: process.env });
  } catch {
    console.error('Failed to prepare minimized Wave-1 publication receipt');
    process.exitCode = 1;
  }
}
