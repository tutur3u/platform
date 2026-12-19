// GH-446 rollback floor guard (Desk e E195(3)): the guard's wiring in all
// serving-workers, satellite and wave-1 publishers (Tasks: tasks-rollback-guard.test.mjs), and mutants that
// prove each wiring site is load-bearing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  allow,
  LIVE,
  mutant,
  refuse,
  refused,
  SIGNED,
  UNSIGNED,
  VERSION,
} from './rollback-floor-guard-test-helper.mjs';
import {
  ROLLBACK_SOURCE_FLOOR,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import { satelliteWrites } from './satellite-worker-writes.mjs';
import {
  CANDIDATE,
  harness,
  SHA,
  servingOnly,
} from './serving-workers.fixture.mjs';
import { publish } from './serving-workers.mjs';
import { gateOrRollBack } from './wave1-production-health.mjs';
import { recoverPublication } from './wave1-production-recovery.mjs';
import {
  guardTrafficRestore,
  restoreRollback,
} from './wave1-production-rollback.mjs';
import { stageSmokeSwitch } from './wave1-staged-publish.mjs';

// Restores: only a restore over this attempt's own 0% stage skips the guard.
const serving = [{ version_id: 'old', percentage: 100 }];
const stage = [...serving, { version_id: 'new', percentage: 0 }];
const switched = [{ version_id: 'new', percentage: 100 }];

test('a restore over the 0% stage unstages without asking the guard', async () => {
  let asked = 0;
  const ask = guardTrafficRestore(async () => {
    asked += 1;
  }, stage);
  await ask(stage);
  await ask([...stage].reverse());
  assert.equal(asked, 0);
  for (const active of [switched, [], undefined, hotfixSplit()])
    await ask(active);
  assert.equal(asked, 4);
});

function hotfixSplit() {
  return [{ version_id: 'hotfix', percentage: 100 }];
}

function plane(initial, { failSwitch = false } = {}) {
  const state = { active: initial, writes: [] };
  const request = async (_url, _token, body) => {
    if (body) {
      state.writes.push(body.versions);
      state.active = body.versions;
      if (
        failSwitch &&
        body.versions.length === 1 &&
        body.versions[0].version_id === 'new'
      )
        throw new Error('switch readback lost');
      return { success: true, result: {} };
    }
    return {
      success: true,
      result: { deployments: [{ versions: state.active }] },
    };
  };
  return { state, request };
}

const rollbackRecord = (state = 'switched') => ({
  state,
  versionId: 'new',
  servingSha: LIVE,
  rollback: { id: 'd-preimage', versions: serving },
});

test('restoreRollback over switched traffic asks the guard and a refusal writes nothing', async () => {
  for (const guard of [refuse, undefined]) {
    const p = plane(switched);
    await assert.rejects(
      restoreRollback({
        script: 's',
        token: 't',
        record: rollbackRecord(),
        request: p.request,
        sleep: allow,
        rollbackGuard: guard,
      }),
      RollbackRefusedError
    );
    assert.deepEqual(p.state.writes, []);
    assert.deepEqual(p.state.active, switched);
  }
  const p = plane(switched);
  await restoreRollback({
    script: 's',
    token: 't',
    record: rollbackRecord(),
    request: p.request,
    sleep: allow,
    rollbackGuard: allow,
  });
  assert.deepEqual(p.state.active, serving);
});

test('restoreRollback over its own 0% stage unstages even when the guard refuses', async () => {
  const p = plane(stage);
  await restoreRollback({
    script: 's',
    token: 't',
    record: rollbackRecord('staged'),
    request: p.request,
    sleep: allow,
    rollbackGuard: refuse,
  });
  assert.deepEqual(p.state.active, serving);
});

// The staged publisher: a switch that landed and then failed rolls back.
const smokeFetcher = async (url) =>
  url.endsWith('/api/build-info')
    ? Response.json({ appName: 'calendar', commitHash: SHA })
    : new Response(null, {
        status: 307,
        headers: { location: 'https://tuturuuu.com/login' },
      });

function staged(
  guard,
  {
    failSwitch = true,
    smoke = smokeFetcher,
    stageSmoke = stageSmokeSwitch,
  } = {}
) {
  const p = plane(serving, { failSwitch });
  const record = {
    state: 'uploaded-version',
    versionId: 'new',
    servingSha: LIVE,
    rollback: { versions: serving },
  };
  const options = {
    app: 'calendar',
    sha: SHA,
    worker: 'tuturuuu-calendar',
    record,
    save() {},
    script: 'https://api.example/script',
    token: 'deploy',
    request: p.request,
    cases: [],
    smokeFetcher: smoke,
    sleep: allow,
    smokeOptions: { attempts: 1 },
  };
  if (guard) options.rollbackGuard = guard;
  return { p, record, done: stageSmoke(options) };
}

test('a landed switch that fails asks the guard; a refusal keeps the candidate serving', async () => {
  for (const guard of [refuse, undefined]) {
    const { p, record, done } = staged(guard);
    await assert.rejects(done, (error) => {
      assert.match(error.message, /Switching traffic failed/);
      assert.match(error.message, /GH-446 E17\/E46 guard/);
      assert.equal(error.uploadFailure.rollbackState, 'refused');
      return true;
    });
    assert.deepEqual(p.state.active, switched);
    assert.equal(record.state, 'rollback-refused');
    assert.equal(record.rollbackResult.state, 'refused');
  }
  const { p, record, done } = staged(allow);
  await assert.rejects(done, /serving deployment is restored/);
  assert.deepEqual(p.state.active, serving);
  assert.equal(record.state, 'switch-failed');
});

test('a failed staged smoke unstages without asking the guard', async () => {
  const { p, record, done } = staged(refuse, {
    failSwitch: false,
    smoke: async () => new Response('x', { status: 500 }),
  });
  await assert.rejects(done, /no traffic moved/);
  assert.deepEqual(p.state.active, serving);
  assert.equal(record.state, 'smoke-failed');
});

// The health gate: an unhealthy switched version rolls back only if allowed.
function unhealthy(guard) {
  const p = plane(switched);
  const record = rollbackRecord();
  const done = gateOrRollBack({
    app: 'calendar',
    sha: SHA,
    record,
    save() {},
    script: 'https://api.example/script',
    token: 'deploy',
    request: p.request,
    healthFetcher: async () => new Response('x', { status: 503 }),
    sleep: allow,
    options: { windowMs: 1_000 },
    ...(guard ? { rollbackGuard: guard } : {}),
  });
  return { p, record, done };
}

test('a failed health gate asks the guard; a refusal keeps the candidate serving', async () => {
  for (const guard of [refuse, undefined]) {
    const { p, record, done } = unhealthy(guard);
    await assert.rejects(done, (error) => {
      assert.match(error.message, /health gate failed/);
      assert.match(error.message, /GH-446 E17\/E46 guard/);
      assert.equal(error.uploadFailure.reason, 'health-rollback-refused');
      assert.equal(error.uploadFailure.rollbackState, 'refused');
      return true;
    });
    assert.deepEqual(p.state.writes, []);
    assert.equal(record.state, 'rollback-refused');
  }
  const { p, record, done } = unhealthy(allow);
  await assert.rejects(done, /rolled back to deployment d-preimage/);
  assert.deepEqual(p.state.active, serving);
  assert.equal(record.state, 'rolled-back');
});

// Recovery holds only the deploy credential and cannot prove the floor: it
// unstages its own 0% stage but never moves traffic back.
function recovery({ state = 'switched', active = switched } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-guard-recover-'));
  const receipt = path.join(dir, 'calendar-production-publication.json');
  fs.writeFileSync(
    receipt,
    JSON.stringify({
      ...rollbackRecord(state),
      app: 'calendar',
      sha: SHA,
      worker: 'tuturuuu-calendar',
      runId: '7',
      runAttempt: '1',
    })
  );
  const p = plane(active);
  const fetcher = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    return Response.json(await p.request(url, 'deploy', body));
  };
  const run = () =>
    recoverPublication({
      app: 'calendar',
      sha: SHA,
      env: {
        GITHUB_REF: 'refs/heads/production',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        PUBLICATION_ENVIRONMENT: 'wave1-calendar-production',
        GITHUB_SHA: SHA,
        GITHUB_RUN_ID: '7',
        GITHUB_RUN_ATTEMPT: '1',
        RUNNER_TEMP: dir,
        WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN: 'deploy',
      },
      accountId: 'a'.repeat(32),
      fetcher,
      sleep: allow,
    });
  return {
    p,
    run,
    receipt: () => JSON.parse(fs.readFileSync(receipt, 'utf8')),
    dir,
  };
}

test('recovery after an interrupted switch refuses to move traffic back', async (t) => {
  for (const state of ['switched', 'rolling-back']) {
    const r = recovery({ state });
    t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
    await assert.rejects(
      r.run(),
      /GH-446 E17\/E46 guard.*cannot prove the rollback floor/u
    );
    assert.deepEqual(r.p.state.writes, []);
    assert.deepEqual(r.p.state.active, switched);
    assert.equal(r.receipt().state, 'rollback-refused');
    assert.equal(r.receipt().rollbackResult.state, 'refused');
  }
});

test('recovery after an interrupted stage still unstages', async (t) => {
  const r = recovery({ state: 'staged', active: stage });
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  assert.equal((await r.run()).state, 'rolled-back');
  assert.deepEqual(r.p.state.active, serving);
});

test('mutant recovery with an allowing guard moves traffic back', async (t) => {
  const m = await mutant(
    'wave1-production-recovery.mjs',
    'rollbackGuard: refuseRollback(RECOVERY_REFUSAL),',
    'rollbackGuard: async () => {},'
  );
  const r = recovery();
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  const fetcher = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    return Response.json(await r.p.request(url, 'deploy', body));
  };
  await m.recoverPublication({
    app: 'calendar',
    sha: SHA,
    env: {
      GITHUB_REF: 'refs/heads/production',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      PUBLICATION_ENVIRONMENT: 'wave1-calendar-production',
      GITHUB_SHA: SHA,
      GITHUB_RUN_ID: '7',
      GITHUB_RUN_ATTEMPT: '1',
      RUNNER_TEMP: r.dir,
      WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN: 'deploy',
    },
    accountId: 'a'.repeat(32),
    fetcher,
    sleep: allow,
  });
  assert.deepEqual(r.p.state.active, serving);
});

// The satellite writer: only `rollback` restores ask the guard.
function satellite(rollbackGuard) {
  const calls = [];
  const steps = [];
  const writes = satelliteWrites({
    cf: {
      deployment: async () => ({ id: 'ours' }),
      deploy: async (worker, versions, _message, onWritten) => {
        calls.push({ worker, versions });
        onWritten('restored-id');
        return { id: 'restored-id', versions };
      },
    },
    worker: 'tuturuuu-chat',
    app: 'chat',
    sha: SHA,
    run: { id: '1', attempt: '1' },
    record: (step, detail) => steps.push({ step, ...detail }),
    receipt: { steps },
    fence: async () => {},
    recoveryFence: async () => {},
    servingOnly: () => servingOnly,
    sameVersions: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    ...(rollbackGuard ? { rollbackGuard } : {}),
  });
  return { writes, calls };
}

test('a satellite rollback asks the guard; a refusal writes nothing', async () => {
  for (const guard of [refuse, undefined]) {
    const { writes, calls } = satellite(guard);
    await assert.rejects(
      writes.restoreGuarded('rollback', 'ours'),
      RollbackRefusedError
    );
    assert.deepEqual(calls, []);
  }
  const { writes, calls } = satellite(allow);
  await writes.restoreGuarded('rollback', 'ours');
  assert.equal(calls.length, 1);
});

test('a satellite unstage never asks the guard', async () => {
  const { writes, calls } = satellite(refuse);
  await writes.restoreGuarded('unstage', 'ours');
  assert.equal(calls.length, 1);
});

// The serving publisher end to end: a failed assignment rolls back only for
// a pre-image the guard allows.
const guardedWrites = {
  guardPublisherWrites: true,
  checkAdmission: async () => {},
  run: { id: '7', attempt: '1' },
};

// The unguarded publisher's assign subprocess fails; the guarded publisher's
// assignment lands and then the public origin stops serving the candidate.
function failedAssignment(guarded, setup = {}) {
  const { state, out, options } = harness({ assignThrows: !guarded, ...setup });
  const fetchImpl = async (url, init = {}) => {
    const [only, extra] = state.deployment.versions;
    const assigned = !extra && only.version_id === CANDIDATE;
    if (
      guarded &&
      assigned &&
      url.endsWith('/api/build-info') &&
      !init.headers?.['Cloudflare-Workers-Version-Overrides']
    )
      return new Response('down', { status: 503 });
    return options.fetchImpl(url, init);
  };
  return {
    state,
    run: (override = {}) =>
      publish('learn', SHA, out, {
        ...options,
        ...(guarded ? guardedWrites : {}),
        fetchImpl,
        ...override,
      }),
  };
}

for (const guarded of [false, true])
  test(`a failed ${guarded ? 'guarded' : 'unguarded'} assignment keeps the candidate when the guard refuses`, async () => {
    // Only the floor's ancestry fails, so the publish itself still proceeds.
    const belowFloor = {
      isAncestor: (ancestor) => ancestor !== ROLLBACK_SOURCE_FLOOR,
    };
    for (const [setup, override] of [
      [{ signer: false }, {}],
      [{}, belowFloor],
    ]) {
      const { state, run } = failedAssignment(guarded, setup);
      await assert.rejects(run(override), /GH-446 E17\/E46 guard/);
      assert.deepEqual(state.deployment.versions, [
        { version_id: CANDIDATE, percentage: 100 },
      ]);
    }
    const { state, run } = failedAssignment(guarded);
    await assert.rejects(run());
    assert.deepEqual(state.deployment.versions, servingOnly);
  });

test('mutant that never asks the guard before a traffic restore rolls back', async () => {
  const m = await mutant(
    'wave1-production-rollback.mjs',
    'if (!sameSplit(active, stage)) await rollbackGuard();',
    'if (false) await rollbackGuard();'
  );
  let asked = 0;
  await m.guardTrafficRestore(async () => {
    asked += 1;
  }, stage)(switched);
  assert.equal(asked, 0);
});

test('mutant restoreRollback without the guard hook rolls switched traffic back', async () => {
  const m = await mutant(
    'wave1-production-rollback.mjs',
    '    beforeWrite: guardTrafficRestore(rollbackGuard, owned[0]),\n',
    ''
  );
  const p = plane(switched);
  await m.restoreRollback({
    script: 's',
    token: 't',
    record: rollbackRecord(),
    request: p.request,
    sleep: allow,
    rollbackGuard: refuse,
  });
  assert.deepEqual(p.state.active, serving);
});

test('mutant staged restore without the guard rolls a landed switch back', async () => {
  const m = await mutant(
    'wave1-staged-publish.mjs',
    '          await askGuard(active);\n',
    ''
  );
  const { p, done } = staged(refuse, { stageSmoke: m.stageSmokeSwitch });
  await assert.rejects(done, /serving deployment is restored/);
  assert.deepEqual(p.state.active, serving);
});

test('mutant satellite writer without the guard rolls back', async () => {
  const m = await mutant(
    'satellite-worker-writes.mjs',
    "    if (reason === 'rollback') await rollbackGuard();\n",
    ''
  );
  const calls = [];
  const writes = m.satelliteWrites({
    cf: {
      deployment: async () => ({ id: 'ours' }),
      deploy: async (_worker, versions, _message, onWritten) => {
        calls.push(versions);
        onWritten('restored-id');
        return { id: 'restored-id', versions };
      },
    },
    worker: 'tuturuuu-chat',
    app: 'chat',
    sha: SHA,
    run: { id: '1', attempt: '1' },
    record: () => {},
    receipt: { steps: [] },
    fence: async () => {},
    recoveryFence: async () => {},
    servingOnly: () => servingOnly,
    sameVersions: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    rollbackGuard: refuse,
  });
  await writes.restoreGuarded('rollback', 'ours');
  assert.equal(calls.length, 1);
});

test('mutant serving recovery without the guard asks nothing before the assign rollback', async () => {
  const m = await mutant(
    'serving-workers-recovery.mjs',
    "    if (operation === 'assign') await rollbackGuard();\n",
    ''
  );
  const real = await import('./serving-workers-recovery.mjs');
  const run = async (createRecovery) => {
    let deployment = {
      id: 'assigned',
      versions: [{ version_id: CANDIDATE, percentage: 100 }],
    };
    const writes = [];
    const recovery = createRecovery({
      cf: {
        deployment: async () => deployment,
        deploy: async (_worker, versions) => {
          writes.push(versions);
          deployment = { id: `r${writes.length}`, versions };
          return deployment;
        },
        versionDetail: async () => UNSIGNED,
      },
      worker: 'tuturuuu-learn',
      sleep: allow,
      now: () => 0,
      record: () => {},
      servingOnly: () => servingOnly,
      sameVersions: (a, b) => JSON.stringify(a) === JSON.stringify(b),
      checkRecovery: async () => {},
      windowMs: 60_000,
      lastObserved: () => null,
      receipt: {
        steps: [{ step: 'source', live: LIVE }],
        rollbackVersion: VERSION,
      },
      isAncestor: () => true,
    });
    await recovery
      .restoreServing('rollback', deployment.versions, undefined, {
        operation: 'assign',
      })
      .catch(() => {});
    return writes;
  };
  assert.deepEqual(await run(real.createRecovery), []);
  assert.notDeepEqual(await run(m.createRecovery), []);
});

// M1: the serving-workers rollback reads the deployment again after the
// guard's reads, and leaves a deployment that changed meanwhile alone.
test('a serving rollback leaves a deployment that changed during the guard alone', async () => {
  const { createRecovery } = await import('./serving-workers-recovery.mjs');
  const hot = [{ version_id: 'hotfix', percentage: 100 }];
  let deployment = {
    id: 'assigned',
    versions: [{ version_id: CANDIDATE, percentage: 100 }],
  };
  const writes = [];
  const records = [];
  const recovery = createRecovery({
    cf: {
      deployment: async () => deployment,
      deploy: async (_worker, versions) => {
        writes.push(versions);
        deployment = { id: `r${writes.length}`, versions };
        return deployment;
      },
      versionDetail: async () => {
        deployment = { id: 'hand', versions: hot }; // lands mid-guard
        return SIGNED;
      },
    },
    worker: 'tuturuuu-learn',
    sleep: allow,
    now: () => 0,
    record: (step, detail) => records.push({ step, ...detail }),
    servingOnly: () => servingOnly,
    sameVersions: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    checkRecovery: async () => {},
    windowMs: 60_000,
    lastObserved: () => null,
    receipt: {
      steps: [{ step: 'source', live: LIVE }],
      rollbackVersion: VERSION,
    },
    isAncestor: () => true,
  });
  await recovery.restoreServing(
    'rollback',
    [{ version_id: CANDIDATE, percentage: 100 }],
    undefined,
    { operation: 'assign' }
  );
  assert.deepEqual(writes, []);
  assert.deepEqual(deployment.versions, hot);
  assert.equal(records.at(-1).step, 'restore-skipped');
  assert.equal(records.at(-1).current, 'hand');
});
