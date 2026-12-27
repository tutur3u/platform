import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { confirmedPreWriteFailure } from './deploy-coordinator-client.mjs';
import { CF_CALL_MS, PUBLISHER_CALL_MS } from './serving-workers-deadline.mjs';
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
      const clock = fakeClock();
      const { state, out, options } = harness({ stageHangs: true });
      const started = Date.now();
      await assert.rejects(
        publish('learn', SHA, out, {
          ...options,
          ...extra,
          ...clock,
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
      const clock = fakeClock();
      const { state, out, options } = harness(stageOption);
      const receiptPath = path.join(out, 'ambiguous.json');
      await assert.rejects(
        publish('learn', SHA, out, {
          ...options,
          ...guarded,
          receiptPath,
          ...clock,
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
  'a guarded stage write the listing never shows is uncertain, not "not landed"',
  { timeout: 10_000 },
  async () => {
    const clock = fakeClock();
    const { state, out, options } = harness({ stageHangs: true });
    const receiptPath = path.join(out, 'not-landed.json');
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        ...guarded,
        receiptPath,
        ...clock,
        stageWindowMs: 300,
      }),
      /stage deadline exceeded.*stage write may have landed unseen/
    );
    assert.deepEqual(state.writes, []);
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    assert.equal(receipt.outcome, 'uncertain');
    assert.equal(receipt.providerWriteStarted, true);
    assert.ok(
      receipt.steps.some(
        (step) =>
          step.step === 'write-unconfirmed' && step.operation === 'stage'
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

test(
  'a stopped assign kills its whole process group before the rollback reads',
  { timeout: 40_000 },
  async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'serving-workers-group-'));
    const pidFile = path.join(dir, 'cf.pid');
    const stub = path.join(dir, 'publisher.mjs');
    // A publisher whose assign starts a "cf" child that outlives it.
    writeFileSync(
      stub,
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [command] = process.argv.slice(2);
if (command === 'publish') {
  console.log(JSON.stringify({ versionId: ${JSON.stringify(CANDIDATE)}, previousVersionId: ${JSON.stringify(SERVING)} }));
} else {
  const cf = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(${JSON.stringify(pidFile)}, String(cf.pid));
  setInterval(() => {}, 1000);
}
`
    );
    const { out, options } = harness();
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const seen = [];
    let cfPid;
    try {
      await assert.rejects(
        publish('learn', SHA, out, {
          ...options,
          exec: undefined,
          publisherScript: stub,
          // GH-1649: long enough for the stub's node start and its cf spawn
          // on a loaded host; the group kill is what this test checks.
          publisherCallMs: 8_000,
          env: { ...options.env, PATH: process.env.PATH },
          fetchImpl: async (url, init) => {
            if (existsSync(pidFile) && url.endsWith('/deployments')) {
              cfPid ??= Number(readFileSync(pidFile, 'utf8'));
              seen.push(alive(cfPid));
            }
            return options.fetchImpl(url, init);
          },
        }),
        /timed out after 8000 ms; the group was killed/
      );
      assert.ok(cfPid > 0, 'the stub started its cf child');
      assert.ok(seen.length > 0, 'the rollback read the deployment');
      assert.deepEqual([...new Set(seen)], [false]);
    } finally {
      // A failed assertion above must not leave the stub's cf child running.
      if (!cfPid && existsSync(pidFile))
        cfPid = Number(readFileSync(pidFile, 'utf8'));
      if (cfPid && alive(cfPid)) process.kill(cfPid, 'SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('the publisher subprocess gets a cf call cap below its own cap', async () => {
  const { out, options } = harness();
  const calls = [];
  await publish('learn', SHA, out, {
    ...options,
    exec: (command, args, opts) => {
      calls.push(opts);
      return options.exec(command, args, opts);
    },
  });
  assert.equal(calls.length, 2);
  for (const { env, timeout } of calls) {
    assert.equal(timeout, 600_000);
    assert.ok(Number(env.VOID_CF_CALL_TIMEOUT_MS) < timeout);
  }
  assert.ok(CF_CALL_MS < PUBLISHER_CALL_MS);
});

test(
  'a stage response that arrives after the window still names the write to restore',
  { timeout: 10_000 },
  async () => {
    // GH-1663: the window closes exactly when the late answer arrives, not
    // on wall time, so a slow host cannot close it before the stage write.
    const windowMs = 60_000;
    for (const extra of [{}, guarded]) {
      let skew = 0;
      const { state, out, options } = harness({
        stageLate: { ms: 0, lag: 5, onAnswer: () => (skew += windowMs + 1) },
      });
      const receiptPath = path.join(out, 'late-stage.json');
      await assert.rejects(
        publish('learn', SHA, out, {
          ...options,
          ...extra,
          receiptPath,
          stageWindowMs: windowMs,
          now: () => Date.now() + skew,
        }),
        /stage deadline exceeded while reading/
      );
      assert.deepEqual(state.deployment.versions, servingOnly);
      const recorded = steps(receiptPath);
      assert.ok(
        recorded.some(
          (step) =>
            step.step === 'provider-write' &&
            step.operation === 'stage' &&
            step.id === 'd1'
        )
      );
      assert.ok(recorded.some((step) => step.step === 'restored'));
      assert.ok(!recorded.some((step) => step.step === 'write-unconfirmed'));
    }
  }
);

test('a lost assign response is found in the listing and rolled back', async () => {
  const { state, out, options } = harness({ assignLost: 5 });
  const receiptPath = path.join(out, 'lost-assign.json');
  await assert.rejects(
    publish('learn', SHA, out, { ...options, ...guarded, receiptPath }),
    /timed out/
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.outcome, 'failed');
  assert.ok(
    receipt.steps.some(
      (step) =>
        step.step === 'provider-write-reconciled' && step.operation === 'assign'
    )
  );
});

test('an assign the listing never shows is uncertain, never "not serving"', async () => {
  const { state, out, options } = harness({ assignLost: Infinity });
  const receiptPath = path.join(out, 'unseen-assign.json');
  await assert.rejects(
    publish('learn', SHA, out, { ...options, ...guarded, receiptPath }),
    /assign write may have landed unseen \(write-unconfirmed/
  );
  // The write did land: the candidate serves, and the receipt does not deny it.
  assert.deepEqual(state.deployment.versions, [
    { version_id: CANDIDATE, percentage: 100 },
  ]);
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.outcome, 'uncertain');
  assert.equal(receipt.latestIsNotServing, undefined);
  assert.ok(
    receipt.steps.some(
      (step) => step.step === 'write-unconfirmed' && step.operation === 'assign'
    )
  );
});

test('a stage retry rejected after an unanswered attempt stays ambiguous', async () => {
  const { out, options, state } = harness({ stageRetryRejected: Infinity });
  const receiptPath = path.join(out, 'retried-stage.json');
  await assert.rejects(
    publish('learn', SHA, out, { ...options, receiptPath }),
    /request rejected after an unanswered attempt[\s\S]*stage write may have landed unseen/
  );
  assert.ok(state.stageAttempts >= 2, 'the stage write was retried');
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.outcome, 'uncertain');
  assert.equal(receipt.latestIsNotServing, undefined);
  const steps = receipt.steps.map(({ step }) => step);
  assert.ok(!steps.includes('write-rejected'));
  assert.ok(steps.includes('write-unconfirmed'));
});

test(
  'an unguarded stage that never answers and never shows up is uncertain',
  { timeout: 10_000 },
  async () => {
    const clock = fakeClock();
    const { out, options } = harness({ stageHangs: true });
    const receiptPath = path.join(out, 'unseen-stage.json');
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        receiptPath,
        ...clock,
        stageWindowMs: 300,
      }),
      /stage write may have landed unseen/
    );
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    assert.equal(receipt.outcome, 'uncertain');
    assert.equal(receipt.latestIsNotServing, undefined);
  }
);

test('a failure before upload applies only to the identified tag publisher', async () => {
  const { state, out, options } = harness({});
  const receiptPath = path.join(out, 'before-upload.json');
  const ref = 'refs/tags/release/learn/' + SHA.slice(0, 12);
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      ...guarded,
      receiptPath,
      run: { ...guarded.run, ref, event: 'workflow_dispatch' },
      checkAdmission: async () => {
        throw new Error('admission refused');
      },
    }),
    /admission refused/u
  );
  assert.deepEqual(state.writes, []);
  const config = {
    publicationReceipt: receiptPath,
    jobStatus: 'failure',
    workerId: '7:1:publish',
    candidateSha: SHA,
    project: 'learn',
    releaseRef: ref,
  };
  assert.equal(confirmedPreWriteFailure(config), false);
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      ...guarded,
      receiptPath,
      run: { ...guarded.run, ref, event: 'workflow_dispatch' },
      fetchImpl: async () => {
        throw new Error('live read failed');
      },
      ...fakeClock(),
    })
  );
  assert.equal(confirmedPreWriteFailure(config), true);
  for (const change of [
    { workerId: '7:2:publish' },
    { project: 'chat' },
    { releaseRef: 'refs/heads/main' },
    { candidateSha: 'different' },
    { jobStatus: 'cancelled' },
  ]) {
    assert.equal(confirmedPreWriteFailure({ ...config, ...change }), false);
  }
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  for (const providerWriteStarted of [true, undefined]) {
    writeFileSync(
      receiptPath,
      JSON.stringify({ ...receipt, providerWriteStarted })
    );
    assert.equal(confirmedPreWriteFailure(config), false);
  }
});
