// Shared synthetic fixtures for the reconciled-refusal tests.
import { matchesReconciledRefusalResolution } from './wave1-native-production-resolution.mjs';
import { minimizePublicationReceipt } from './wave1-native-publication-receipt.mjs';

// Synthetic identities only: no record of this kind exists yet.
export const REPOSITORY = 'fixture/platform';
export const SHA = 'c'.repeat(40);
export const SERVING_SHA = '5'.repeat(40);
export const DIGEST = 'd'.repeat(64);
export const CANDIDATE = 'c0000000-0000-4000-8000-000000000002';
export const BASELINE = 'b0000000-0000-4000-8000-000000000001';
export const BASELINE_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000001';
export const SWITCH_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000002';
export const RESTORE_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000003';
export const OTHER = 'f0000000-0000-4000-8000-000000000009';
export const entry = (version_id, percentage = 100) => ({
  version_id,
  percentage,
});

export function localRecord(overrides = {}) {
  return {
    schema: 1,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    sha: SHA,
    digest: DIGEST,
    runId: '9001',
    runAttempt: '1',
    versionId: CANDIDATE,
    servingSha: SERVING_SHA,
    rollback: { id: BASELINE_DEPLOYMENT, versions: [entry(BASELINE)] },
    state: 'rollback-refused',
    rollbackResult: { state: 'refused', reason: 'below-floor' },
    ...overrides,
  };
}

export function fixture(serving) {
  const live =
    serving === 'candidate'
      ? { id: SWITCH_DEPLOYMENT, versions: [entry(CANDIDATE)] }
      : { id: RESTORE_DEPLOYMENT, versions: [entry(BASELINE)] };
  const resolution = {
    outcome: 'refused-rollback-reconciled',
    repository: REPOSITORY,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    runId: '9001',
    runAttempt: '1',
    sha: SHA,
    digest: DIGEST,
    receiptState: 'rollback-refused',
    serving,
    versionId: CANDIDATE,
    versionNumber: 42,
    currentDeploymentId: live.id,
    currentVersionId: live.versions[0].version_id,
    deskAckId: 'DESK-ACK-1',
    ...(serving === 'candidate' ? {} : { restoreAckId: 'RESTORE-ACK-1' }),
    authority:
      'Security Desk code ACK DESK-ACK-1; per-Worker restore ACK RESTORE-ACK-1.',
  };
  const context = {
    env: { GITHUB_REPOSITORY: REPOSITORY, GITHUB_RUN_ID: '9100' },
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    run: { id: 9001, head_sha: SHA },
    job: { run_id: 9001, run_attempt: 1 },
    receipt: minimizePublicationReceipt(localRecord()),
    rollback: live,
  };
  return { resolution, context };
}

export const matches = ({ resolution, context }) =>
  matchesReconciledRefusalResolution(resolution, context);
