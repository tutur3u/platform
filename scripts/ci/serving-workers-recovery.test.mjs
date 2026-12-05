import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CANDIDATE,
  fakeClock,
  harness,
  SERVING,
  SHA,
  servingOnly,
} from './serving-workers.fixture.mjs';
import { publish } from './serving-workers.mjs';

const guarded = {
  guardPublisherWrites: true,
  checkAdmission: async () => {},
  run: { id: '7', attempt: '1' },
};
const steps = (receiptPath) =>
  JSON.parse(readFileSync(receiptPath, 'utf8')).steps;

test(
  'a stage write that never answers stops at the stage deadline and serving stays alone',
  { timeout: 10_000 },
  async () => {
    for (const extra of [{}, guarded]) {
      const { state, out, options } = harness({ stageHangs: true });
      const started = Date.now();
      await assert.rejects(
        publish('learn', SHA, out, {
          ...options,
          ...extra,
          stageWindowMs: 300,
        }),
        /stage deadline exceeded while reading tuturuuu-learn\/deployments/
      );
      assert.ok(Date.now() - started < 5_000);
      assert.deepEqual(state.deployment.versions, servingOnly);
    }
  }
);

test(
  'an ambiguous guarded stage write is reconciled from the listing and restored',
  { timeout: 10_000 },
  async () => {
    for (const stageOption of [
      { stageFails: true },
      { stageHangs: 'commit' },
    ]) {
      const { state, out, options } = harness(stageOption);
      const receiptPath = path.join(out, 'ambiguous.json');
      await assert.rejects(
        publish('learn', SHA, out, {
          ...options,
          ...guarded,
          receiptPath,
          stageWindowMs: 300,
        }),
        /Cloudflare 503|stage deadline exceeded/
      );
      assert.deepEqual(state.deployment.versions, servingOnly);
      const recorded = steps(receiptPath);
      assert.ok(
        recorded.some(
          (step) =>
            step.step === 'provider-write-reconciled' &&
            step.operation === 'stage' &&
            step.id === 'd1'
        )
      );
      assert.ok(recorded.some((step) => step.step === 'restored'));
      assert.ok(!recorded.some((step) => step.step === 'restore-failed'));
    }
  }
);

test(
  'a guarded stage write that never landed needs no restore',
  { timeout: 10_000 },
  async () => {
    const { state, out, options } = harness({ stageHangs: true });
    const receiptPath = path.join(out, 'not-landed.json');
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        ...guarded,
        receiptPath,
        stageWindowMs: 300,
      }),
      /stage deadline exceeded/
    );
    assert.deepEqual(state.writes, []);
    assert.ok(
      steps(receiptPath).some(
        (step) =>
          step.step === 'restore-not-needed' && step.reconciled === 'stage'
      )
    );
  }
);

test('a recovery that overruns its window fails loudly with the stage left behind', async () => {
  const { state, out, options } = harness({ smokeStatus: 500 });
  const receiptPath = path.join(out, 'overrun.json');
  let error;
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      ...fakeClock(),
      receiptPath,
      recoveryWindowMs: 8_000,
    }),
    (thrown) => {
      error = thrown;
      return true;
    }
  );
  assert.match(error.message, /smoke failed/);
  assert.match(
    error.message,
    new RegExp(
      `unstage recovery failed: unstage recovery deadline exceeded .*; last observed deployment d1 \\(${SERVING} 100%, ${CANDIDATE} 0%\\)`
    )
  );
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.outcome, 'uncertain');
  const failed = receipt.steps.find((step) => step.step === 'restore-failed');
  assert.equal(failed.phase, 'unstage');
  assert.deepEqual(failed.lastDeployment.versions, [
    { version_id: SERVING, percentage: 100 },
    { version_id: CANDIDATE, percentage: 0 },
  ]);
  // Nothing was restored: the 0% stage is still active, and the error says so.
  assert.equal(state.deployment.versions.length, 2);
});
