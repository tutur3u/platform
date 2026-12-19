// GH-446 rollback floor guard through the wave-1 production publisher, run as
// production runs it: a read-only `preflight` step, then an `upload` step
// that holds only the deploy credential (wave1-native-production-inputs
// refuses the read token and GITHUB_TOKEN there). The preflight records the
// guard's verdict; the upload's restores only consult it. A missing, stale or
// refused verdict refuses, and no credential ever turns into an allow.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ROLLBACK_SOURCE_FLOOR,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import { newId, oldId, setup } from './wave1-native-production-test-helper.mjs';
import { restoreRollback } from './wave1-production-rollback.mjs';
import { recordedGuard } from './wave1-rollback-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const serving = [{ version_id: oldId, percentage: 100 }];
const stage = [...serving, { version_id: newId, percentage: 0 }];
const switched = [{ version_id: newId, percentage: 100 }];
const SOURCE = 'c'.repeat(40);

const receiptPath = (p) =>
  path.join(p.env.RUNNER_TEMP, 'calendar-production-publication.json');
const receipt = (p) => JSON.parse(fs.readFileSync(receiptPath(p), 'utf8'));

// Production's auth: an unauthenticated Cloudflare read answers 401, and a
// GitHub compare without a token fails. `failFloorRead` makes the guard's
// floor compare fail even with credentials (the preflight's other reads,
// version details included, still answer).
function productionFetch(p, { failFloorRead = false } = {}) {
  return async (url, options = {}) => {
    const auth = options.headers?.Authorization;
    const floorRead = url.includes(`/compare/${ROLLBACK_SOURCE_FLOOR}...`);
    if (failFloorRead && floorRead)
      return new Response('{"success":false}', { status: 503 });
    if (!auth && url.startsWith('https://api.cloudflare.com/'))
      return new Response('{"success":false,"errors":[{"code":10000}]}', {
        status: 401,
      });
    if (!auth && url.startsWith('https://api.github.com/'))
      return new Response('{"message":"Requires authentication"}', {
        status: 401,
      });
    return p.fetcher(url, options);
  };
}

/** Runs the two production steps; `between` may edit the record. */
async function steps(p, { main, fetcher = productionFetch(p), between } = {}) {
  const { WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN: _deploy, ...readOnly } = p.env;
  await p.run({
    main,
    argv: ['calendar', p.env.GITHUB_SHA, 'preflight'],
    env: readOnly,
    fetcher,
  });
  if (between) {
    const record = receipt(p);
    between(record);
    fs.writeFileSync(receiptPath(p), JSON.stringify(record));
  }
  const {
    WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN: _read,
    GITHUB_TOKEN: _github,
    ...deployOnly
  } = p.env;
  return p.run({
    main,
    argv: ['calendar', p.env.GITHUB_SHA, 'upload'],
    env: deployOnly,
    fetcher,
  });
}

function unhealthy(t, mutate = () => {}) {
  const p = setup(t);
  p.state.unstagedStatus[newId] = 503;
  mutate(p.state);
  return p;
}

function assertRefused(p, reason) {
  assert.deepEqual(p.state.deploymentWrites, [stage, switched]);
  assert.equal(p.state.active, newId);
  const record = receipt(p);
  assert.equal(record.state, 'rollback-refused');
  assert.equal(record.rollbackResult.state, 'refused');
  if (reason) assert.match(record.rollbackResult.reason, reason);
}

test('split steps: an allowed rollback after a failed gate restores serving', async (t) => {
  const p = unhealthy(t);
  await assert.rejects(steps(p), /rolled back to deployment/);
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
  assert.equal(p.state.active, oldId);
  const record = receipt(p);
  assert.equal(record.rollbackResult.state, 'restored');
  assert.deepEqual(record.rollbackFloor, {
    versionId: oldId,
    sourceSha: record.servingSha,
    sha: p.env.GITHUB_SHA,
    runId: p.env.GITHUB_RUN_ID,
    runAttempt: p.env.GITHUB_RUN_ATTEMPT,
    allowed: true,
  });
  // The guard read only in the preflight, with the read-only credentials.
  assert.ok(p.state.floorCompares.length >= 1);
});

test('split steps: an unsigned pre-image refuses the rollback', async (t) => {
  const p = unhealthy(t, (state) => {
    state.rollbackSigner = false;
  });
  await assert.rejects(steps(p), /GH-446|Nothing was rolled back/);
  assertRefused(p, /does not bind/);
  assert.equal(receipt(p).rollbackFloor.allowed, false);
});

test('split steps: a pre-image behind the floor refuses the rollback', async (t) => {
  const p = unhealthy(t, (state) => {
    state.floorCompareStatus = 'behind';
  });
  await assert.rejects(steps(p), /GH-446|Nothing was rolled back/);
  assertRefused(p, /not .* or a descendant/);
});

test('split steps: guard reads that fail in the preflight refuse, never allow', async (t) => {
  const p = unhealthy(t);
  await assert.rejects(
    steps(p, { fetcher: productionFetch(p, { failFloorRead: true }) }),
    /GH-446|Nothing was rolled back/
  );
  assertRefused(p, /could not be read/);
});

for (const [name, edit, reason] of [
  [
    'a missing verdict',
    (r) => delete r.rollbackFloor,
    /no preflight rollback verdict/,
  ],
  [
    'a verdict for another version',
    (r) => (r.rollbackFloor.versionId = newId),
    /versionId/,
  ],
  [
    'a verdict for another source',
    (r) => (r.rollbackFloor.sourceSha = SOURCE),
    /sourceSha/,
  ],
  [
    'a verdict for another release SHA',
    (r) => (r.rollbackFloor.sha = SOURCE),
    /run's sha$/,
  ],
  [
    'a verdict from another run attempt',
    (r) => (r.rollbackFloor.runAttempt = '2'),
    /runAttempt/,
  ],
  [
    'a verdict that is not exactly true',
    (r) => (r.rollbackFloor.allowed = 'true'),
    /refused this rollback/,
  ],
])
  test(`split steps: ${name} refuses the rollback`, async (t) => {
    const p = unhealthy(t);
    await assert.rejects(
      steps(p, { between: edit }),
      /GH-446|Nothing was rolled back/
    );
    assertRefused(p, reason);
  });

// M2: a switch whose write lands but answers an error restores over traffic
// the candidate took, so it asks the guard (the stageSmokeSwitch path).
function landedSwitchFails(p) {
  const fetcher = productionFetch(p);
  return async (url, options = {}) => {
    const response = await fetcher(url, options);
    if (
      options.method === 'POST' &&
      url.endsWith('/deployments') &&
      p.state.deploymentWrites.length === 2
    )
      return new Response('{"success":false}', { status: 500 });
    return response;
  };
}

test('split steps: a landed switch that fails restores when the guard allows', async (t) => {
  const p = setup(t);
  await assert.rejects(
    steps(p, { fetcher: landedSwitchFails(p) }),
    /Switching traffic failed/
  );
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
  assert.equal(p.state.active, oldId);
  assert.equal(receipt(p).state, 'switch-failed');
});

test('split steps: a landed switch that fails keeps the candidate when the guard refuses', async (t) => {
  const p = setup(t);
  p.state.rollbackSigner = false;
  await assert.rejects(
    steps(p, { fetcher: landedSwitchFails(p) }),
    /GH-446|Nothing was rolled back/
  );
  assertRefused(p, /does not bind/);
});

test('the recorded guard refuses an unbound target and allows only an exact true verdict', async () => {
  const env = { GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '1' };
  const base = {
    sha: 'a'.repeat(40),
    servingSha: SOURCE,
    rollback: { versions: serving },
  };
  const verdict = {
    versionId: oldId,
    sourceSha: SOURCE,
    sha: 'a'.repeat(40),
    runId: '7',
    runAttempt: '1',
    allowed: true,
  };
  await recordedGuard(env, { ...base, rollbackFloor: verdict })();
  const refuses = (record, runEnv = env) =>
    assert.rejects(recordedGuard(runEnv, record)(), RollbackRefusedError);
  await refuses({ ...base, rollbackFloor: null });
  await refuses({ ...base, rollbackFloor: 'allowed' });
  await refuses({ ...base, rollbackFloor: { ...verdict, allowed: false } });
  // A split or missing rollback target has no single version to bind.
  await refuses({
    ...base,
    rollback: { versions: [...serving, { version_id: newId, percentage: 0 }] },
    rollbackFloor: verdict,
  });
  await refuses({
    ...base,
    servingSha: undefined,
    rollbackFloor: { ...verdict, sourceSha: undefined },
  });
  await refuses({ ...base, rollbackFloor: verdict }, { GITHUB_RUN_ID: '7' });
});

// Mutants: each copy imports its siblings from this directory, so only the
// mutated line differs.
const mutantDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave1-guard-split-'));
test.after(() => fs.rmSync(mutantDir, { recursive: true, force: true }));
let mutantCount = 0;
async function mutant(file, from, to) {
  const source = fs.readFileSync(path.join(HERE, file), 'utf8');
  assert.equal(source.split(from).length, 2, 'mutation site must be unique');
  const copy = path.join(mutantDir, `m${(mutantCount += 1)}-${file}`);
  fs.writeFileSync(
    copy,
    source
      .replace(from, to)
      .replace(
        /from '\.\/([^']+)'/gu,
        (_match, sibling) =>
          `from '${pathToFileURL(path.join(HERE, sibling)).href}'`
      )
  );
  return copy;
}

async function mutantPublisher(guardModule) {
  const file = 'wave1-native-production.mjs';
  const source = fs.readFileSync(path.join(HERE, file), 'utf8');
  const copy = path.join(mutantDir, `m${(mutantCount += 1)}-${file}`);
  fs.writeFileSync(
    copy,
    source.replace(/from '\.\/([^']+)'/gu, (_match, sibling) =>
      sibling === 'wave1-rollback-guard.mjs'
        ? `from '${pathToFileURL(guardModule).href}'`
        : `from '${pathToFileURL(path.join(HERE, sibling)).href}'`
    )
  );
  return (await import(pathToFileURL(copy).href)).main;
}

test('mutant: a preflight that records an allow on a failed read rolls back', async (t) => {
  const guard = await mutant(
    'wave1-rollback-guard.mjs',
    '      ...binding,\n      allowed: false,',
    '      ...binding,\n      allowed: true,'
  );
  const main = await mutantPublisher(guard);
  const p = unhealthy(t);
  await assert.rejects(
    steps(p, { main, fetcher: productionFetch(p, { failFloorRead: true }) })
  );
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
});

test('mutant: a restore guard that ignores the binding uses a stale verdict', async (t) => {
  const guard = await mutant(
    'wave1-rollback-guard.mjs',
    'if (value === null || value === undefined || verdict[key] !== value)',
    'if (false)'
  );
  const main = await mutantPublisher(guard);
  const p = unhealthy(t);
  await assert.rejects(
    steps(p, { main, between: (r) => (r.rollbackFloor.versionId = newId) })
  );
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
});

// M1: the guard reads for many round-trips between the active-deployment read
// and the write. A deployment that changes meanwhile is left alone.
test('a deployment that changes while the guard reads is not overwritten', async () => {
  const hot = [
    { version_id: 'c3333333-3333-4333-8333-333333333333', percentage: 100 },
  ];
  let active = switched;
  const writes = [];
  const request = async (_url, _token, body) => {
    if (body) {
      writes.push(body.versions);
      active = body.versions;
      return { success: true, result: { id: 'w' } };
    }
    return {
      success: true,
      result: { deployments: [{ id: 'd', versions: active }] },
    };
  };
  const record = { versionId: newId, rollback: { id: 'r', versions: serving } };
  await assert.rejects(
    restoreRollback({
      script: 's',
      token: 't',
      record,
      request,
      sleep: async () => {},
      rollbackGuard: async () => {
        active = hot; // an operator's hotfix lands while the guard reads
      },
    }),
    /after its checks/
  );
  assert.deepEqual(writes, []);
  assert.deepEqual(active, hot);
});

async function mutantMain(from, to) {
  const copy = await mutant('wave1-native-production.mjs', from, to);
  return (await import(pathToFileURL(copy).href)).main;
}

test('mutant: restore-time guard reads (the H1 design) refuse every rollback in production', async (t) => {
  const main = await mutantMain(
    'const guard = floor.recordedGuard(env, record);',
    'const guard = floor.wave1RollbackGuard(env, record, fetcher, topologyToken, script);'
  );
  const p = unhealthy(t);
  await assert.rejects(steps(p, { main }));
  assert.deepEqual(p.state.deploymentWrites, [stage, switched]);
  assert.match(receipt(p).rollbackResult.reason, /could not be read/);
});

test('mutant: an always-allowing stage guard rolls a landed switch back unsigned', async (t) => {
  const main = await mutantMain(
    '        rollbackGuard: guard,\n        beforeEffect:',
    '        rollbackGuard: async () => {},\n        beforeEffect:'
  );
  const p = setup(t);
  p.state.rollbackSigner = false;
  await assert.rejects(steps(p, { main, fetcher: landedSwitchFails(p) }));
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
});
