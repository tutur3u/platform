import {
  canonicalDeploymentId,
  sameSplit,
  UUID_PATTERN,
} from './wave1-production-deployments.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  isMinimizedReceipt,
  noWriteRollbackFingerprint,
  receiptMatchesSplit,
  receiptVersionKey,
  reconcilableStates,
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
// An upload that wrote a version and then failed keeps its pending receipt.
const uploadedNotServingReceiptKeys = [
  'app',
  'digest',
  'rollbackFingerprint',
  'runAttempt',
  'runId',
  'schema',
  'sha',
  'state',
  'versionRecorded',
  'worker',
];
const versionAnnotationKeys = [
  'workers/message',
  'workers/tag',
  'workers/triggered_by',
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

/**
 * Match one reviewed upload that wrote a version, failed before recording it,
 * and never served. The minimized pending receipt must hold exactly its
 * identity, digest and the no-write rollback proof of the reviewed baseline,
 * and that baseline must still serve: any other serving state needs review.
 */
export function matchesUploadedNotServingResolution(
  resolution,
  { env, app, worker, run, job, receipt, rollback }
) {
  const receiptBaseline = [
    { version_id: resolution.receiptBaselineVersionId, percentage: 100 },
  ];
  const receiptBaselineProof = noWriteRollbackFingerprint(receipt, {
    id: resolution.receiptBaselineDeploymentId,
    versions: receiptBaseline,
  });
  const uploadSteps = Array.isArray(job.steps)
    ? job.steps.filter((step) => step?.name === uploadStepName)
    : [];
  return (
    resolution.outcome === 'uploaded-not-serving' &&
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
      uploadedNotServingReceiptKeys
    ) &&
    receipt.state === 'pending' &&
    receipt.versionRecorded === false &&
    receipt.digest === resolution.digest &&
    receiptBaselineProof !== undefined &&
    receipt.rollbackFingerprint === receiptBaselineProof &&
    canonicalDeploymentId(rollback?.id) ===
      canonicalDeploymentId(resolution.receiptBaselineDeploymentId) &&
    isDeepStrictEqual(
      canonicalSplit(rollback?.versions),
      canonicalSplit(receiptBaseline)
    ) &&
    uploadSteps.length === 1 &&
    uploadSteps[0]?.conclusion === 'failure'
  );
}

/**
 * Match the exact hosted version a reviewed uploaded-not-serving record pins:
 * its id, number and upload annotations, for the same app and Worker, while
 * no deployment, active or historical, has ever named it.
 */
export function matchesUploadedNotServingVersion(
  resolution,
  { repository, app, worker, version, deployments }
) {
  const annotations = version?.annotations;
  const annotationKeys =
    annotations !== null && typeof annotations === 'object'
      ? Object.keys(annotations).sort()
      : [];
  const id = canonicalDeploymentId(version?.id);
  return (
    resolution.outcome === 'uploaded-not-serving' &&
    repository === resolution.repository &&
    app === resolution.app &&
    worker === resolution.worker &&
    UUID_PATTERN.test(resolution.versionId ?? '') &&
    id === canonicalDeploymentId(resolution.versionId) &&
    version.number === resolution.versionNumber &&
    Number.isSafeInteger(version.number) &&
    isDeepStrictEqual(annotationKeys, versionAnnotationKeys) &&
    annotations?.['workers/message'] === resolution.sha &&
    annotations?.['workers/tag'] === resolution.digest &&
    annotations?.['workers/triggered_by'] === 'version_upload' &&
    Array.isArray(deployments) &&
    deployments.length > 0 &&
    deployments.every(
      (deployment) =>
        Array.isArray(deployment?.versions) &&
        deployment.versions.every(
          (entry) => canonicalDeploymentId(entry?.version_id) !== id
        )
    )
  );
}

/** Canonical ids of hosted versions that exactly match a reviewed record. */
export function resolvedUploadedNotServingIds({
  repository,
  app,
  worker,
  versions,
  deployments,
}) {
  const ids = new Set();
  for (const resolution of resolutions)
    for (const version of versions)
      if (
        matchesUploadedNotServingVersion(resolution, {
          repository,
          app,
          worker,
          version,
          deployments,
        })
      )
        ids.add(canonicalDeploymentId(version.id));
  return ids;
}

/**
 * Match the exact hosted version a reviewed staged-never-served record pins:
 * its id, number, source and digest annotations, for the same app and Worker.
 * No publication receipt exists for a version staged outside the workflow, so
 * the deployment history is the proof: one pinned deployment named it at 0%
 * beside the serving version at 100%, no other deployment has ever named it,
 * and that same serving version alone is active now.
 */
export function matchesStagedNeverServedVersion(
  resolution,
  { repository, app, worker, version, deployments }
) {
  const id = canonicalDeploymentId(version?.id);
  const history = Array.isArray(deployments) ? deployments : [];
  const serving = { version_id: resolution.servingVersionId, percentage: 100 };
  const staging = history.filter(
    (deployment) =>
      canonicalDeploymentId(deployment?.id) ===
      canonicalDeploymentId(resolution.stagingDeploymentId)
  );
  return (
    resolution.outcome === 'staged-never-served' &&
    repository === resolution.repository &&
    app === resolution.app &&
    worker === resolution.worker &&
    UUID_PATTERN.test(resolution.versionId ?? '') &&
    id === canonicalDeploymentId(resolution.versionId) &&
    version.number === resolution.versionNumber &&
    Number.isSafeInteger(version.number) &&
    version.annotations?.['workers/message'] === resolution.sha &&
    version.annotations?.['workers/tag'] === resolution.digest &&
    sameSplit(history[0]?.versions, [serving]) &&
    staging.length === 1 &&
    sameSplit(staging[0]?.versions, [
      serving,
      { version_id: id, percentage: 0 },
    ]) &&
    history.every(
      (deployment) =>
        staging.includes(deployment) ||
        (Array.isArray(deployment?.versions) &&
          deployment.versions.every(
            (entry) => canonicalDeploymentId(entry?.version_id) !== id
          ))
    )
  );
}

// Same shape as other workflow ACK ids, minus a trailing `.` or `:` that a
// citation would strip; the Desk's own numbering stays out.
const ackId = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,126}[A-Za-z0-9_-])?$/u;
const isAckId = (value) => typeof value === 'string' && ackId.test(value);
// One approval never counts twice: ids differing only in case are the same ACK.
const sameAck = (a, b) => a.toLowerCase() === b.toLowerCase();
const cites = (text, id) =>
  typeof text === 'string' &&
  text
    .split(/[\s,;()]+/u)
    .map((token) => token.replace(/[.:]+$/u, ''))
    .includes(id);

/**
 * A reconciled refusal record names the Security Desk ACK that cleared it in
 * `deskAckId`. Unless the candidate still serves, a release owner restored the
 * rollback split by hand, and the record also names that per-Worker restore
 * ACK in `restoreAckId`, a different id even ignoring case. A kept candidate
 * names no restore ACK. Its free-text `authority` cites each id as a whole
 * token. A record without them never matches, so the app stays blocked.
 */
export function hasReconciledAuthority(resolution) {
  return (
    isAckId(resolution.deskAckId) &&
    cites(resolution.authority, resolution.deskAckId) &&
    (resolution.serving === 'candidate'
      ? !Object.hasOwn(resolution, 'restoreAckId')
      : isAckId(resolution.restoreAckId) &&
        !sameAck(resolution.restoreAckId, resolution.deskAckId) &&
        cites(resolution.authority, resolution.restoreAckId))
  );
}

const reconciledReceiptKeys = (receipt) =>
  [
    'app',
    'digest',
    'rollbackSplitFingerprint',
    'runAttempt',
    'runId',
    'schema',
    'sha',
    'state',
    'versionFingerprint',
    'worker',
    ...(Object.hasOwn(receipt, 'servingSha') ? ['servingSha'] : []),
  ].sort();

/**
 * Match one reviewed attempt whose restore the rollback floor guard refused,
 * or whose restore could not be confirmed, after a release owner settled what
 * serves under a per-Worker Security Desk ACK. The record pins the exact live
 * deployment that settlement left: the candidate kept at 100% (`candidate`),
 * or the receipt's own recorded rollback split restored by hand (`rollback`).
 * The minimized receipt must bind the candidate version and that rollback
 * split, so a record cannot name a version or split the attempt never held.
 * Any later deployment differs from the pinned one and blocks again.
 * `concurrent-change` has no such kind: another writer's split is not a state
 * this attempt recorded, so no receipt proof can bind it.
 */
export function matchesReconciledRefusalResolution(
  resolution,
  { env, app, worker, run, job, receipt, rollback }
) {
  const live = [{ version_id: resolution.currentVersionId, percentage: 100 }];
  const candidate =
    UUID_PATTERN.test(resolution.versionId ?? '') &&
    receipt?.versionFingerprint !== undefined &&
    receiptVersionKey(receipt, resolution.versionId) ===
      receipt.versionFingerprint;
  const keepsCandidate =
    resolution.serving === 'candidate' &&
    canonicalDeploymentId(resolution.currentVersionId) ===
      canonicalDeploymentId(resolution.versionId);
  const restoresRollback =
    resolution.serving === 'rollback' &&
    canonicalDeploymentId(resolution.currentVersionId) !==
      canonicalDeploymentId(resolution.versionId) &&
    receiptMatchesSplit(receipt, live);
  return (
    resolution.outcome === 'refused-rollback-reconciled' &&
    hasReconciledAuthority(resolution) &&
    reconcilableStates.has(resolution.receiptState) &&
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
      reconciledReceiptKeys(receipt)
    ) &&
    receipt.state === resolution.receiptState &&
    /^[a-f0-9]{64}$/u.test(resolution.digest ?? '') &&
    receipt.digest === resolution.digest &&
    candidate &&
    (keepsCandidate || restoresRollback) &&
    UUID_PATTERN.test(resolution.currentDeploymentId ?? '') &&
    canonicalDeploymentId(rollback?.id) ===
      canonicalDeploymentId(resolution.currentDeploymentId) &&
    isDeepStrictEqual(canonicalSplit(rollback?.versions), canonicalSplit(live))
  );
}

/**
 * The one reviewed record that settles this receipt against the live
 * deployment, or undefined when none matches. Two matches fail closed.
 */
export function matchedReconciledRefusal(context, records = resolutions) {
  const matched = records.filter((resolution) =>
    matchesReconciledRefusalResolution(resolution, context)
  );
  if (matched.length === 0) return;
  assert.equal(
    matched.length,
    1,
    'Ambiguous reconciled refusal records; owner reconciliation required'
  );
  return matched[0];
}

/**
 * The serving baseline a matched reconciled refusal proves for the next
 * attempt. A kept candidate serves the attempt's own SHA; a restored rollback
 * serves the SHA that attempt's preflight proved for it, when the receipt
 * kept one.
 */
export function reconciledRefusalBaseline(resolution, context) {
  const versionId = context.rollback.versions[0].version_id;
  if (resolution.serving === 'candidate')
    return { versionId, sha: context.receipt.sha };
  return /^[a-f0-9]{40}$/u.test(context.receipt.servingSha ?? '')
    ? { versionId, sha: context.receipt.servingSha }
    : { versionId };
}

/**
 * Match the candidate a reviewed `rollback` settlement left hosted but not
 * serving: its exact id, number and upload annotations, while the pinned
 * deployment that restored the rollback version is the live one.
 */
export function matchesReconciledRefusalVersion(
  resolution,
  { repository, app, worker, version, deployments }
) {
  const id = canonicalDeploymentId(version?.id);
  const history = Array.isArray(deployments) ? deployments : [];
  return (
    resolution.outcome === 'refused-rollback-reconciled' &&
    resolution.serving === 'rollback' &&
    repository === resolution.repository &&
    app === resolution.app &&
    worker === resolution.worker &&
    UUID_PATTERN.test(resolution.versionId ?? '') &&
    id === canonicalDeploymentId(resolution.versionId) &&
    id !== canonicalDeploymentId(resolution.currentVersionId) &&
    Number.isSafeInteger(version.number) &&
    version.number === resolution.versionNumber &&
    version.annotations?.['workers/message'] === resolution.sha &&
    version.annotations?.['workers/tag'] === resolution.digest &&
    canonicalDeploymentId(history[0]?.id) ===
      canonicalDeploymentId(resolution.currentDeploymentId) &&
    sameSplit(history[0]?.versions, [
      { version_id: resolution.currentVersionId, percentage: 100 },
    ])
  );
}

/**
 * Canonical ids of hosted versions a reviewed inactive-version record pins. A
 * reconciled refusal pins its candidate only through `reconciledRecord`, the
 * reviewed record this preflight's history walk matched against the receipt;
 * any other record naming the same live deployment pins nothing.
 */
export function resolvedInactiveVersionIds(context) {
  const ids = resolvedUploadedNotServingIds(context);
  for (const resolution of resolutions)
    for (const version of context.versions)
      if (matchesStagedNeverServedVersion(resolution, { ...context, version }))
        ids.add(canonicalDeploymentId(version.id));
  const { reconciledRecord } = context;
  if (reconciledRecord !== undefined && resolutions.includes(reconciledRecord))
    for (const version of context.versions)
      if (
        matchesReconciledRefusalVersion(reconciledRecord, {
          ...context,
          version,
        })
      )
        ids.add(canonicalDeploymentId(version.id));
  return ids;
}

/** Reviewed append-only resolutions apply to one immutable receipt, never a run range. */
export function isResolvedFailedNoWrite(context) {
  return resolutions.some(
    (resolution) =>
      matchesFailedNoWriteResolution(resolution, context) ||
      matchesRefusedBeforeWriteResolution(resolution, context) ||
      matchesUploadedNotServingResolution(resolution, context)
  );
}

/**
 * A resolved no-write source or digest is an app-level identity: it must not be
 * hosted by any production Worker that app publishes to, including a Worker
 * whose name differs from the one recorded in the resolution. Only the bypass
 * predicate above is pinned to the recorded Worker. This check stays required
 * for every split-baseline record, so a hosted version blocks admission even
 * when both baselines match. Uploaded-not-serving and staged-never-served
 * records are exempt: their reviewed version is expected to stay hosted, and
 * only its exact pinned version is admitted (see
 * matchesUploadedNotServingVersion and matchesStagedNeverServedVersion).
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
