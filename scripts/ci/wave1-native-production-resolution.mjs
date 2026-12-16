import { canonicalDeploymentId } from './wave1-production-deployments.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  isMinimizedReceipt,
  noWriteRollbackFingerprint,
} from './wave1-native-publication-receipt.mjs';

const canonicalSplit = (versions) =>
  Array.isArray(versions)
    ? versions.map(
        (version) =>
          version && {
            ...version,
            version_id: canonicalDeploymentId(version.version_id),
          }
      )
    : versions;

const resolutions = JSON.parse(
  readFileSync(
    new URL('./wave1-native-production-resolutions.json', import.meta.url)
  )
);

/** The only publish step that holds the production write credential. */
export const uploadStepName = 'Upload once without attaching serving topology';
const resolvedNoWriteOutcomes = new Set([
  'failed-no-write',
  'refused-before-write',
]);
// A pre-write refusal leaves the minimized receipt with its identity only.
const refusedBeforeWriteReceiptKeys = [
  'app',
  'runAttempt',
  'runId',
  'schema',
  'sha',
  'state',
  'worker',
];

/**
 * Match one reviewed record without trusting agreement between external objects.
 * `receiptBaseline*` must equal the baseline the receipt captured; `currentBaseline*`
 * must equal the live rollback read at preflight. Legacy `baseline*` keys never match.
 */
export function matchesFailedNoWriteResolution(
  resolution,
  { env, app, worker, run, job, receipt, rollback }
) {
  const receiptBaseline = [
    { version_id: resolution.receiptBaselineVersionId, percentage: 100 },
  ];
  const currentBaseline = [
    { version_id: resolution.currentBaselineVersionId, percentage: 100 },
  ];
  const minimized = isMinimizedReceipt(receipt);
  const receiptBaselineProof =
    minimized &&
    noWriteRollbackFingerprint(receipt, {
      id: resolution.receiptBaselineDeploymentId,
      versions: receiptBaseline,
    });
  return (
    resolution.outcome === 'failed-no-write' &&
    env.GITHUB_REPOSITORY === resolution.repository &&
    env.GITHUB_RUN_ID !== resolution.runId &&
    app === resolution.app &&
    receipt.app === app &&
    worker === resolution.worker &&
    receipt.worker === worker &&
    String(run.id) === resolution.runId &&
    String(job.run_id) === resolution.runId &&
    receipt.runId === resolution.runId &&
    String(job.run_attempt) === resolution.runAttempt &&
    receipt.runAttempt === resolution.runAttempt &&
    run.head_sha === resolution.sha &&
    receipt.sha === resolution.sha &&
    receipt.digest === resolution.digest &&
    receipt.state === 'pending' &&
    (minimized
      ? receipt.versionRecorded === false
      : !Object.hasOwn(receipt, 'versionId')) &&
    canonicalDeploymentId(rollback.id) ===
      canonicalDeploymentId(resolution.currentBaselineDeploymentId) &&
    isDeepStrictEqual(
      canonicalSplit(rollback.versions),
      canonicalSplit(currentBaseline)
    ) &&
    (minimized
      ? receiptBaselineProof !== undefined &&
        receipt.rollbackFingerprint === receiptBaselineProof
      : canonicalDeploymentId(receipt.rollback?.id) ===
          canonicalDeploymentId(resolution.receiptBaselineDeploymentId) &&
        isDeepStrictEqual(
          canonicalSplit(receipt.rollback?.versions),
          canonicalSplit(receiptBaseline)
        )) &&
    !Object.keys(resolution).some((key) => key.startsWith('baseline'))
  );
}

/**
 * Match one reviewed upload attempt that the pre-write fence refused. The
 * fence runs before the receipt leaves `preflight` and before any provider
 * write, so the minimized receipt must hold exactly its identity and that
 * state: any digest or version evidence means the upload went further.
 */
export function matchesRefusedBeforeWriteResolution(
  resolution,
  { env, app, worker, run, job, receipt }
) {
  const uploadSteps = Array.isArray(job.steps)
    ? job.steps.filter((step) => step?.name === uploadStepName)
    : [];
  return (
    resolution.outcome === 'refused-before-write' &&
    env.GITHUB_REPOSITORY === resolution.repository &&
    env.GITHUB_RUN_ID !== resolution.runId &&
    app === resolution.app &&
    receipt.app === app &&
    worker === resolution.worker &&
    receipt.worker === worker &&
    String(run.id) === resolution.runId &&
    String(job.run_id) === resolution.runId &&
    receipt.runId === resolution.runId &&
    String(job.run_attempt) === resolution.runAttempt &&
    receipt.runAttempt === resolution.runAttempt &&
    run.head_sha === resolution.sha &&
    receipt.sha === resolution.sha &&
    isMinimizedReceipt(receipt) &&
    isDeepStrictEqual(
      Object.keys(receipt).sort(),
      refusedBeforeWriteReceiptKeys
    ) &&
    receipt.state === 'preflight' &&
    uploadSteps.length === 1 &&
    uploadSteps[0]?.conclusion === 'failure' &&
    /^[a-f0-9]{64}$/u.test(resolution.digest ?? '')
  );
}

/** Reviewed append-only resolutions apply to one immutable receipt, never a run range. */
export function isResolvedFailedNoWrite(context) {
  return resolutions.some(
    (resolution) =>
      matchesFailedNoWriteResolution(resolution, context) ||
      matchesRefusedBeforeWriteResolution(resolution, context)
  );
}

/**
 * A resolved no-write source or digest is an app-level identity: it must not be
 * hosted by any production Worker that app publishes to, including a Worker
 * whose name differs from the one recorded in the resolution. Only the bypass
 * predicate above is pinned to the recorded Worker. This check stays required
 * for every split-baseline record, so a hosted version blocks admission even
 * when both baselines match.
 */
export function assertResolvedVersionsAbsent({ app, versions }) {
  for (const resolution of resolutions) {
    if (
      !resolvedNoWriteOutcomes.has(resolution.outcome) ||
      resolution.app !== app
    )
      continue;
    for (const version of versions)
      assert.ok(
        version.annotations?.['workers/message'] !== resolution.sha &&
          version.annotations?.['workers/tag'] !== resolution.digest,
        'Resolved no-write source or digest exists in hosted versions; owner reconciliation required'
      );
  }
}
