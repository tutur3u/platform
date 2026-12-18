import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';
import {
  proveUploadNotServing,
  uncertainPublication,
} from './satellite-worker-writes.mjs';
import { satelliteUploadGate } from './satellite-workers-production.mjs';
import { finish } from './deploy-coordinator-client.mjs';
import { run as coordinatorRun } from './deploy-coordinator-client-fixture.mjs';
import { harness, SHA } from './serving-workers.fixture.mjs';
import { publish } from './serving-workers.mjs';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const account = 'a'.repeat(32);
const worker = 'tuturuuu-chat';
const versions = `/accounts/${account}/workers/scripts/${worker}/versions`;
const userAgent = expectedCfUserAgent();

async function postVersion({ reserve, verifyDeployment, cloudflare }) {
  const steps = [];
  const logged = [];
  const forwarded = [];
  const original = console.error;
  console.error = (line) => logged.push(line);
  let status;
  try {
    await gatedSatelliteUpload({
      account,
      worker,
      token: 'synthetic-write-token',
      reserve: reserve ?? (async () => {}),
      revalidate: async () => {},
      verifyDeployment: verifyDeployment ?? (async () => {}),
      record: (step, detail) => steps.push({ step, ...detail }),
      cloudflare: async (url, init) => {
        forwarded.push(url.pathname);
        return cloudflare(url, init);
      },
      execute: async (base, token) => {
        const response = await fetch(base + versions, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': userAgent,
          },
          body: 'synthetic',
        });
        status = response.status;
        await response.arrayBuffer();
      },
    });
  } finally {
    console.error = original;
  }
  return { status, steps, logged, forwarded };
}

test('a version POST refused at its fence is never forwarded and says why', async () => {
  const { status, steps, logged, forwarded } = await postVersion({
    verifyDeployment: async () => {
      throw new Error('serving deployment changed during upload\nsecond line');
    },
    cloudflare: async () => assert.fail('a fenced POST must not be forwarded'),
  });
  assert.equal(status, 409);
  assert.deepEqual(forwarded, []);
  assert.deepEqual(steps, [
    { step: 'upload-gate-closed', versionForwarded: false },
  ]);
  assert.equal(logged.length, 1);
  assert.match(
    logged[0],
    /refused POST \S+\/versions \(fence: serving deployment changed during upload\)$/
  );
});

test('a version POST whose provider call throws counts as forwarded', async () => {
  const { status, steps, logged } = await postVersion({
    cloudflare: async () => {
      throw new Error('socket hang up');
    },
  });
  assert.equal(status, 409);
  assert.deepEqual(steps, [
    { step: 'upload-gate-closed', versionForwarded: true },
  ]);
  // Only fence failures carry their message.
  assert.match(logged[0], /\(provider\)$/);
});

test('a version POST still at its fence when the gate closes is never forwarded', async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let reached;
  const atFence = new Promise((resolve) => {
    reached = resolve;
  });
  const steps = [];
  const logged = [];
  const forwarded = [];
  const original = console.error;
  console.error = (line) => logged.push(line);
  try {
    await gatedSatelliteUpload({
      account,
      worker,
      token: 'synthetic-write-token',
      reserve: async () => {
        reached();
        await held;
      },
      revalidate: async () => {},
      verifyDeployment: async () => {},
      record: (step, detail) => steps.push({ step, ...detail }),
      cloudflare: async (url) => {
        forwarded.push(url.pathname);
        return Response.json({ success: true });
      },
      // The publisher dies while its version POST waits at the fence.
      execute: async (base, token) => {
        fetch(base + versions, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': userAgent,
          },
          body: 'synthetic',
        }).catch(() => {});
        await atFence;
      },
    });
    assert.deepEqual(steps, [
      { step: 'upload-gate-closed', versionForwarded: false },
    ]);
    release();
    for (let i = 0; i < 100 && logged.length === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    console.error = original;
  }
  assert.deepEqual(forwarded, []);
  assert.match(logged.at(-1) ?? '', /\/versions \(closed\)$/);
});

test('an answered version POST counts as forwarded', async () => {
  const { status, steps } = await postVersion({
    cloudflare: async () => Response.json({ success: false }, { status: 400 }),
  });
  assert.equal(status, 400);
  assert.deepEqual(steps, [
    { step: 'upload-gate-closed', versionForwarded: true },
  ]);
});

const pendingUpload = { step: 'pending-write', operation: 'upload' };
const closed = (versionForwarded) => ({
  step: 'upload-gate-closed',
  versionForwarded,
});
const notServing = { step: 'upload-not-serving', deployment: 'd' };
const uncertain = (steps, { version, guarded = true } = {}) =>
  uncertainPublication({ steps, version }, guarded);

test('a guarded upload without a version ID needs proof before it is certain', () => {
  assert.equal(uncertain([pendingUpload]), true);
  assert.equal(uncertain([pendingUpload, closed(true)]), true);
  assert.equal(uncertain([pendingUpload, closed(false)]), false);
  assert.equal(uncertain([pendingUpload, notServing]), false);
  assert.equal(uncertain([pendingUpload, closed(true), notServing]), false);
  // Proof must follow the last upload reservation.
  assert.equal(uncertain([closed(false), pendingUpload]), true);
  assert.equal(uncertain([notServing, pendingUpload]), true);
  assert.equal(uncertain([pendingUpload, closed(false), pendingUpload]), true);
  // Only an explicit false settles the gate record.
  assert.equal(
    uncertain([pendingUpload, { step: 'upload-gate-closed' }]),
    true
  );
});

test('upload proof never clears an unconfirmed or failed restore write', () => {
  for (const step of ['write-unconfirmed', 'restore-failed']) {
    assert.equal(uncertain([pendingUpload, closed(false), { step }]), true);
    assert.equal(uncertain([pendingUpload, notServing, { step }]), true);
  }
});

test('an unguarded or identified upload is not uncertain on its own', () => {
  assert.equal(uncertain([pendingUpload], { guarded: false }), false);
  assert.equal(uncertain([pendingUpload], { version: 'v' }), false);
});

test('only a successful fresh read records that the upload serves nothing', async () => {
  const steps = [];
  const record = (step, detail) => steps.push({ step, ...detail });
  assert.equal(
    await proveUploadNotServing({
      verifyDeployment: async () => {
        throw new Error('serving deployment changed during upload');
      },
      record,
      deployment: 'before',
    }),
    false
  );
  assert.deepEqual(steps, []);
  assert.equal(
    await proveUploadNotServing({
      verifyDeployment: async () => {},
      record,
      deployment: 'before',
    }),
    true
  );
  assert.deepEqual(steps, [
    { step: 'upload-not-serving', deployment: 'before' },
  ]);
});

// Drives the production upload wrapper with a stand-in publisher that
// reserves the upload and then fails or answers.
async function runWrapper({
  publisher,
  verifyDeployment,
  prepare = async () => {},
}) {
  const steps = [];
  const record = (step, detail = {}) => steps.push({ step, ...detail });
  let verifies = 0;
  const upload = satelliteUploadGate(
    { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: 'synthetic' },
    { worker },
    {
      outDir: 'synthetic-out',
      receiptPath: 'synthetic-receipt.json',
      prepare: async (...args) => {
        steps.push({ step: 'prepare' });
        return prepare(...args);
      },
      execute: async (_command, _args, _env, gate) => {
        // The gate records its own closing step through the publish record.
        assert.equal(gate.record, record);
        await gate.reserve('upload');
        return publisher();
      },
    }
  );
  const run = upload(['publish'], {
    before: { id: 'deployment-before' },
    serving: 'serving-version',
    record,
    fence: async () => {},
    verifyDeployment: async () => {
      verifies += 1;
      return verifyDeployment();
    },
  });
  return { run, steps, verifies: () => verifies };
}

test('a failed upload whose fresh read still shows the old deployment is settled', async () => {
  const failure = new Error('uploaded version rejected: synthetic');
  const { run, steps, verifies } = await runWrapper({
    publisher: async () => {
      throw failure;
    },
    verifyDeployment: async () => {},
  });
  await assert.rejects(run, (error) => error === failure);
  assert.equal(verifies(), 1);
  assert.deepEqual(
    steps.map(({ step }) => step),
    ['prepare', 'pending-write', 'upload-not-serving']
  );
  assert.equal(steps[2].deployment, 'deployment-before');
  assert.equal(uncertain(steps), false);
});

test('a failed upload whose fresh read fails stays uncertain and keeps its own error', async () => {
  const failure = new Error('publisher exited with 1');
  const { run, steps } = await runWrapper({
    publisher: async () => {
      throw failure;
    },
    verifyDeployment: async () => {
      throw new Error('serving deployment changed during upload');
    },
  });
  await assert.rejects(run, (error) => error === failure);
  assert.deepEqual(
    steps.map(({ step }) => step),
    ['prepare', 'pending-write']
  );
  assert.equal(uncertain(steps), true);
});

test('a successful upload returns the publisher result without an extra read', async () => {
  const { run, steps, verifies } = await runWrapper({
    publisher: async () =>
      'log line\n{"versionId":"v","previousVersionId":"s"}\n',
    verifyDeployment: async () => assert.fail('no read after success'),
  });
  assert.deepEqual(await run, { versionId: 'v', previousVersionId: 's' });
  assert.equal(verifies(), 0);
  assert.deepEqual(
    steps.map(({ step }) => step),
    ['prepare', 'pending-write']
  );
});

test('the upload is prepared with the publication context before the publisher runs', async () => {
  let prepared;
  const { run, steps } = await runWrapper({
    prepare: async (config, context) => {
      prepared = { config, context };
    },
    publisher: async () => '{"versionId":"v"}',
    verifyDeployment: async () => assert.fail('no read after success'),
  });
  await run;
  assert.equal(steps[0].step, 'prepare');
  assert.equal(prepared.config.worker, worker);
  assert.equal(prepared.context.outDir, 'synthetic-out');
  assert.equal(prepared.context.receiptPath, 'synthetic-receipt.json');
  assert.equal(prepared.context.serving, 'serving-version');
  assert.equal(typeof prepared.context.record, 'function');
});

test('a failed preparation never runs the publisher or reads the deployment', async () => {
  const failure = new Error('The live version differs from the captured one');
  let published = false;
  const { run, steps, verifies } = await runWrapper({
    prepare: async () => {
      throw failure;
    },
    publisher: async () => {
      published = true;
    },
    verifyDeployment: async () => assert.fail('no read without an upload'),
  });
  await assert.rejects(run, (error) => error === failure);
  assert.equal(published, false);
  assert.equal(verifies(), 0);
  assert.deepEqual(
    steps.map(({ step }) => step),
    ['prepare']
  );
});

// Publishes through serving-workers with a guarded upload that reserves,
// records the given proof and fails, and returns the written receipt.
async function failedPublish(proof) {
  const { out, options } = harness();
  const receiptPath = path.join(out, 'settle-receipt.json');
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      guardPublisherWrites: true,
      checkAdmission: async () => {},
      run: { id: '7', attempt: '1' },
      receiptPath,
      uploadGate: async (args, context) => {
        context.record('pending-write', {
          operation: 'upload',
          expectedDeployment: context.before.id,
        });
        await proof(context, args);
        throw new Error('synthetic upload failure');
      },
    }),
    /synthetic upload failure/
  );
  return JSON.parse(readFileSync(receiptPath, 'utf8'));
}

test('publish settles a failed upload only with proof, and flags a possible newest version', async () => {
  const cases = [
    [() => {}, 'uncertain', undefined],
    [
      ({ record }) => record('upload-gate-closed', closed(true)),
      'uncertain',
      undefined,
    ],
    [
      ({ record }) => record('upload-gate-closed', closed(false)),
      'failed',
      undefined,
    ],
    [
      ({ record, before }) => {
        record('upload-gate-closed', closed(true));
        record('upload-not-serving', { deployment: before.id });
      },
      'failed',
      true,
    ],
  ];
  for (const [proof, outcome, latestIsNotServing] of cases) {
    const receipt = await failedPublish(async (context) => proof(context));
    assert.equal(receipt.outcome, outcome);
    assert.equal(receipt.latestIsNotServing, latestIsNotServing);
  }
});

test('the production wrapper settles a rejected upload with the real fresh read', async () => {
  const receipt = await failedPublish(async (context, args) => {
    const upload = satelliteUploadGate(
      { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: 'synthetic' },
      { worker: 'tuturuuu-learn' },
      {
        execute: async (_command, _args, _env, gate) => {
          gate.record('upload-gate-closed', { versionForwarded: true });
          throw new Error('uploaded version rejected: synthetic');
        },
      }
    );
    await upload(args, context).catch(() => {});
  });
  assert.equal(receipt.outcome, 'failed');
  assert.equal(receipt.latestIsNotServing, true);
  assert.ok(receipt.steps.some(({ step }) => step === 'upload-not-serving'));
});

test('a failed preparation reaches the caller unchanged and leaves a failure-safe receipt', async () => {
  const { out, options } = harness();
  const receiptPath = path.join(out, 'prepare-receipt.json');
  const failure = new Error('The live version differs from the captured one');
  const upload = satelliteUploadGate(
    { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: 'synthetic' },
    { worker: 'tuturuuu-learn' },
    {
      prepare: async () => {
        throw failure;
      },
      execute: async () => assert.fail('no publisher after a failed prepare'),
    }
  );
  await assert.rejects(
    publish('learn', SHA, out, {
      ...options,
      guardPublisherWrites: true,
      checkAdmission: async () => {},
      run: { id: '7', attempt: '1' },
      receiptPath,
      uploadGate: upload,
    }),
    (error) => error === failure
  );
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.outcome, 'failed');
  assert.equal(receipt.latestIsNotServing, undefined);
  assert.equal(
    receipt.steps.some(({ step }) => step === 'pending-write'),
    false
  );
  assert.equal(uncertainPublication(receipt, true), false);
});

test('the coordinator client sends failureSafe only for a failed satellite receipt', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'settle-client-'));
  for (const [outcome, failureSafe, failureReason] of [
    ['failed', true, 'JOB_FAILED'],
    ['uncertain', false, 'PUBLISH_OUTCOME_UNKNOWN'],
  ]) {
    const receiptPath = path.join(dir, `${outcome}.json`);
    writeFileSync(
      receiptPath,
      JSON.stringify({ app: 'calendar', sourceSha: SHA, outcome })
    );
    const h = coordinatorRun(
      {
        DC_JOB_STATUS: 'failure',
        DC_SATELLITE_RECEIPT: receiptPath,
        GITHUB_SHA: SHA,
      },
      {
        'POST /v1/projects/calendar/environments/production/deployments/:id/complete':
          [{ body: { status: outcome === 'failed' ? 'failed' : 'unknown' } }],
      }
    );
    await finish(h.client, {
      readState: () => ({
        deploymentId: '11111111-1111-4111-8111-111111111111',
        grant: { attemptId: 'attempt-1', epoch: 3 },
      }),
      removeState: () => {},
      stopHeartbeat: () => {},
    });
    const body = JSON.parse(
      h.server.calls.find(({ path: p }) => p.endsWith('/complete')).init.body
    );
    assert.equal(body.outcome, 'failed');
    assert.equal(body.failureSafe, failureSafe);
    assert.equal(body.failureReason, failureReason);
  }
});
