import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  acknowledgedRows,
  checkFailureWindow,
  isolated,
  retryAllowed,
  verifyPublisherFailure,
} from './main-follow-failure.mjs';

const sha = 'a'.repeat(40);
const next = 'b'.repeat(40);
const at = Date.now();
const row = {
  app: 'roadmap',
  inFlight: null,
  queued: null,
  blockedByEnv: false,
  held: false,
  liveDiverged: false,
  lastOutcome: {
    sha,
    outcome: 'failed',
    reason: 'FAILED_BEFORE_WRITE',
    runId: 20,
    finishedAt: at,
  },
  preWriteFailure: { sha, runId: 20, driverRunId: '10', count: 1, at },
  lastPublisherFailureAt: at,
};
const env = {
  MAIN_FOLLOW_SELECTED: 'roadmap',
  MAIN_FOLLOW_NEWEST_GREEN_SHA: sha,
  GITHUB_RUN_ID: '10',
  PUBLISHER_RUN: '20',
};

test('one pre-write failure is scoped to the confirmed publisher and driver', () => {
  verifyPublisherFailure([row], env);
  for (const field of Object.keys(env)) {
    assert.throws(() =>
      verifyPublisherFailure([row], { ...env, [field]: 'wrong' })
    );
  }
  for (const change of [
    { inFlight: {} },
    { inFlight: undefined },
    { queued: undefined },
    { blockedByEnv: undefined },
    { queued: {} },
    { blockedByEnv: true },
    { lastOutcome: null },
    { preWriteFailure: null },
    { lastPublisherFailureAt: at + 1 },
  ]) {
    assert.throws(() => verifyPublisherFailure([{ ...row, ...change }], env));
  }
  assert.equal(
    isolated({
      ...row,
      lastOutcome: { ...row.lastOutcome, reason: 'ENV_DEPLOY_FAILED' },
    }),
    false
  );
});

test('two different failures stop the queue for a rolling hour even across a success', () => {
  const other = {
    app: 'chat',
    lastPublisherFailureAt: at + 1,
    lastOutcome: { outcome: 'succeeded' },
  };
  checkFailureWindow([row, row], at + 2);
  assert.throws(() => checkFailureWindow([row, other], at + 3599999));
  checkFailureWindow([row, other], at + 3600000);
});

test('a failure after the first write pauses only its app', () => {
  const live = 'c'.repeat(40);
  const paused = {
    ...row,
    liveSha: live,
    queued: { sha, lastError: 'ENV_DEPLOY_FAILED' },
    preWriteFailure: undefined,
    lastOutcome: {
      ...row.lastOutcome,
      reason: 'ENV_DEPLOY_FAILED',
      driverRunId: '10',
    },
  };
  const own = { ...env, MAIN_FOLLOW_BASE: live };
  assert.equal(verifyPublisherFailure([paused], own), 'started');
  for (const field of Object.keys(own))
    assert.throws(() =>
      verifyPublisherFailure([paused], { ...own, [field]: 'wrong' })
    );
  for (const change of [
    { inFlight: {} },
    { held: true },
    { blockedByEnv: true },
    { liveDiverged: true },
    { liveSha: sha },
    { liveSha: undefined },
    { lastOutcome: { ...paused.lastOutcome, outcome: 'cancelled' } },
    { lastOutcome: { ...paused.lastOutcome, reason: 'IN_FLIGHT_TIMEOUT' } },
  ])
    assert.throws(() =>
      verifyPublisherFailure([{ ...paused, ...change }], own)
    );
  // A second app within the hour points to a shared fault.
  assert.throws(
    () =>
      verifyPublisherFailure(
        [paused, { app: 'chat', lastPublisherFailureAt: at }],
        own
      ),
    /Two apps failed/u
  );
});

test('the second failure in a row that wrote nothing pauses the app', () => {
  for (const count of [1, 2, 3]) {
    const failed = {
      ...row,
      preWriteFailure: { ...row.preWriteFailure, count },
    };
    assert.equal(
      verifyPublisherFailure([failed], env),
      count >= 2 ? 'paused' : 'retried'
    );
  }
});

test('one automatic retry requires a descendant', () => {
  assert.equal(
    retryAllowed(row, sha, () => sha),
    false
  );
  assert.equal(
    retryAllowed(row, next, () => next),
    false
  );
  for (const count of [1, 2, 3, 4]) {
    const state = {
      ...row,
      preWriteFailure: { ...row.preWriteFailure, count },
    };
    assert.equal(
      retryAllowed(state, next, () => sha),
      count < 2
    );
  }
  assert.equal(retryAllowed({ app: 'chat' }, next), true);
});

test('named recovery covers only its exact failed dispatch and original queue', () => {
  const failed = {
    app: 'chat',
    inFlight: null,
    blockedByEnv: false,
    held: false,
    liveDiverged: false,
    lastOutcome: {
      sha,
      runId: 22,
      driverRunId: '11',
      outcome: 'failed',
      reason: 'ENV_DEPLOY_FAILED',
    },
    queued: { sha, attempts: 0, lastError: 'ENV_DEPLOY_FAILED' },
  };
  const recovery = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    RECOVER_RUN: '11',
  };
  const scope = { app: 'chat' };
  assert.equal(acknowledgedRows([failed], recovery, scope)[0].queued, null);
  for (const [input, request, train] of [
    [failed, recovery, { app: '' }],
    [failed, recovery, { app: 'roadmap' }],
    [failed, { ...recovery, RECOVER_RUN: '12' }, scope],
    [{ ...failed, held: true }, recovery, scope],
    [{ ...failed, queued: { ...failed.queued, attempts: 1 } }, recovery, scope],
  ])
    assert.equal(acknowledgedRows([input], request, train)[0], input);
});
