import assert from 'node:assert/strict';
import test from 'node:test';
import { UPLOAD_CONCURRENCY } from './web-vinext-hosted-publish.mjs';
import {
  familiesFixture,
  heldUploads,
  inFlight,
  tick,
  until,
  uploadError,
} from './web-vinext-hosted-upload-concurrency.fixture.mjs';

// Held uploads a test never settles fail the test at the timeout.
const SETTLE = { timeout: 10_000 };
const PHASE_FAILED = {
  name: 'Error',
  message: 'A selected family failed its release phase',
};
const NOT_STARTED = 'preimage-armed';

const writes = (f, kind) =>
  f.calls.filter((call) => call.kind === kind).map(({ family }) => family);

function assertNotStarted(f, families) {
  for (const family of families) {
    const evidence = f.receipt().families[family];
    assert.equal(evidence.status, NOT_STARTED, family);
    assert.equal(evidence.candidateVersion, undefined, family);
    assert.equal(evidence.failureCheck, undefined, family);
  }
  assert.deepEqual(
    writes(f, 'upload').filter((family) => families.includes(family)),
    []
  );
}

test(
  'the upload phase runs three families at a time in selection order',
  SETTLE,
  async (t) => {
    assert.equal(UPLOAD_CONCURRENCY, 3);
    const uploads = heldUploads();
    const f = familiesFixture(t, { upload: uploads.upload });
    assert.equal(f.families.length, 6);
    const run = f.execute();
    for (let done = 0; done < f.families.length; done += 1) {
      await until(() => uploads.launched.length === Math.min(done + 3, 6));
      for (let turn = 0; turn < 5; turn += 1) await tick();
      assert.equal(uploads.launched.length, Math.min(done + 3, 6));
      assert.ok(uploads.counter.now <= 3);
      uploads.resolve(f.families[done]);
    }
    const receipt = await run;
    assert.equal(uploads.counter.peak, 3);
    assert.deepEqual(uploads.launched, f.families);
    assert.deepEqual(writes(f, 'stage'), f.families);
    for (const family of f.families)
      assert.equal(receipt.families[family].status, 'live');
  }
);

test(
  'a failed first upload stops new launches while in-flight uploads finish',
  SETTLE,
  async (t) => {
    const uploads = heldUploads();
    const f = familiesFixture(t, { upload: uploads.upload });
    const [first, second, third, ...rest] = f.families;
    const run = f.execute();
    // The phase can fail while the test still checks launches.
    run.catch(() => {});
    await until(() => uploads.launched.length === 3);
    uploads.reject(first, uploadError());
    for (let turn = 0; turn < 20; turn += 1) await tick();
    assert.deepEqual(uploads.launched, [first, second, third]);
    uploads.resolve(second);
    uploads.resolve(third);
    for (let turn = 0; turn < 20; turn += 1) await tick();
    assert.deepEqual(uploads.launched, [first, second, third]);
    await assert.rejects(run, PHASE_FAILED);
    const receipt = f.receipt();
    assert.equal(receipt.failed, true);
    assert.equal(receipt.families[first].status, 'uploading');
    assert.equal(receipt.families[first].failureCheck, 'upload-command');
    for (const family of [second, third]) {
      assert.equal(receipt.families[family].status, 'uploaded');
      assert.equal(
        receipt.families[family].candidateVersion,
        `candidate-${family}`
      );
    }
    assertNotStarted(f, rest);
    assert.deepEqual(writes(f, 'stage'), []);
    assert.deepEqual(writes(f, 'promote'), []);
  }
);

test(
  'a failure in the third in-flight upload leaves the rest unstarted',
  SETTLE,
  async (t) => {
    const uploads = heldUploads();
    const f = familiesFixture(t, { upload: uploads.upload });
    const [a, b, c, d, e, last] = f.families;
    const run = f.execute();
    // The phase can fail while the test still checks launches.
    run.catch(() => {});
    await until(() => uploads.launched.length === 3);
    uploads.resolve(a);
    await until(() => uploads.launched.length === 4);
    uploads.resolve(b);
    await until(() => uploads.launched.length === 5);
    uploads.reject(c, uploadError());
    for (let turn = 0; turn < 20; turn += 1) await tick();
    assert.deepEqual(uploads.launched, [a, b, c, d, e]);
    uploads.resolve(d);
    uploads.resolve(e);
    for (let turn = 0; turn < 20; turn += 1) await tick();
    assert.deepEqual(uploads.launched, [a, b, c, d, e]);
    await assert.rejects(run, PHASE_FAILED);
    const receipt = f.receipt();
    for (const family of [a, b, d, e])
      assert.equal(receipt.families[family].status, 'uploaded');
    assert.equal(receipt.families[c].failurePhase, 'uploading');
    assertNotStarted(f, [last]);
    assert.deepEqual(writes(f, 'stage'), []);
  }
);

test(
  'every family keeps its full release evidence when all uploads succeed',
  SETTLE,
  async (t) => {
    const f = familiesFixture(t);
    const receipt = await f.execute();
    assert.deepEqual(Object.keys(receipt.families), f.families);
    for (const family of f.families) {
      const { verifiedAt, ...evidence } = receipt.families[family];
      assert.ok(Number.isFinite(Date.parse(verifiedAt)));
      assert.deepEqual(evidence, {
        sealSha256: 'b'.repeat(64),
        status: 'live',
        preimage: {
          version: `preimage-${family}`,
          deployment: `baseline-${family}`,
        },
        candidateVersion: `candidate-${family}`,
        stageDeployment: `stage-${family}`,
        promoteDeployment: `promote-${family}`,
      });
      assert.deepEqual(
        f.calls
          .filter((call) => call.family === family)
          .map(({ kind, status }) => [kind, status]),
        [
          ['snapshot', 'reading-preimage'],
          ['upload', 'uploading'],
          ['stage', 'uploaded'],
          ['promote', 'staged-and-verified'],
        ]
      );
    }
    assert.equal(receipt.failed, undefined);
    assert.ok(Number.isFinite(Date.parse(receipt.verifiedAt)));
  }
);

test(
  'preimage reads and staging still run every selected family at once',
  SETTLE,
  async (t) => {
    const snapshotCounter = inFlight();
    const stageCounter = inFlight();
    const f = familiesFixture(t, { snapshotCounter, stageCounter });
    await f.execute();
    assert.equal(snapshotCounter.peak, 6);
    assert.equal(stageCounter.peak, 6);
  }
);

test(
  'a rejected upload records the same failure evidence alone or among six',
  SETTLE,
  async (t) => {
    const uploadFailure = {
      exitCode: null,
      signal: null,
      timedOut: false,
      category: 'unclassified',
      cloudflareCodes: [],
      errno: null,
    };
    async function failedEvidence(families) {
      const f = familiesFixture(t, {
        families,
        upload: async (target) => {
          if (target.family === families[0]) throw uploadError(uploadFailure);
          return { id: `candidate-${target.family}` };
        },
      });
      await assert.rejects(f.execute(), PHASE_FAILED);
      const { failedAt, ...evidence } = f.receipt().families[families[0]];
      assert.ok(Number.isFinite(Date.parse(failedAt)));
      return evidence;
    }
    const expected = {
      sealSha256: 'b'.repeat(64),
      status: 'uploading',
      preimage: {
        version: 'preimage-api-core',
        deployment: 'baseline-api-core',
      },
      failurePhase: 'uploading',
      failureCheck: 'upload-command',
      uploadFailure,
    };
    const all = familiesFixture(t).families;
    assert.equal(all[0], 'api-core');
    assert.deepEqual(await failedEvidence(['api-core']), expected);
    assert.deepEqual(await failedEvidence(all), expected);
  }
);
