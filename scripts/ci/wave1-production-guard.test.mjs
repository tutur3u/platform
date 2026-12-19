// GH-446 rollback floor guard (Desk e E195(3)) end to end through the wave-1
// production publisher in mode `all`: a failed health gate after the switch
// asks the guard before restoring the recorded deployment. A refusal keeps
// the candidate serving and writes nothing more; an allowed rollback still
// restores even when the preflight deadline expired long before the gate ran.
// The production two-step run (preflight, then a deploy-only upload) is in
// wave1-production-guard-split.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newId, oldId, setup } from './wave1-native-production-test-helper.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const serving = [{ version_id: oldId, percentage: 100 }];
const stage = [...serving, { version_id: newId, percentage: 0 }];
const switched = [{ version_id: newId, percentage: 100 }];

const receipt = (p) =>
  JSON.parse(
    fs.readFileSync(
      path.join(p.env.RUNNER_TEMP, 'calendar-production-publication.json'),
      'utf8'
    )
  );

function unhealthy(t, mutate = () => {}) {
  const p = setup(t);
  p.state.unstagedStatus[newId] = 503;
  mutate(p.state);
  return p;
}

function assertRefused(p) {
  assert.deepEqual(p.state.deploymentWrites, [stage, switched]);
  assert.equal(p.state.active, newId);
  const record = receipt(p);
  assert.equal(record.state, 'rollback-refused');
  assert.equal(record.rollbackResult.state, 'refused');
}

test('a failed gate over a serving version without the signer refuses the rollback', async (t) => {
  const p = unhealthy(t, (state) => {
    state.rollbackSigner = false;
  });
  await assert.rejects(p.run(), /GH-446|Nothing was rolled back/);
  assertRefused(p);
});

test('a failed gate over a serving SHA behind the floor refuses the rollback', async (t) => {
  const p = unhealthy(t, (state) => {
    state.floorCompareStatus = 'behind';
  });
  await assert.rejects(p.run(), /GH-446|Nothing was rolled back/);
  assertRefused(p);
  assert.ok(p.state.floorCompares.length >= 1);
});

// The gate runs long after the preflight deadline. The guard's verdict is
// recorded in the preflight, so an expired deadline cannot turn an allowed
// rollback into a refusal. The switch write is held until the deadline has
// certainly expired, so the rollback that follows runs past it on any host.
// The helper's fake fetch, like fetch, refuses a request whose signal aborted.
const PREFLIGHT_MS = 2_000;
function lateSwitch(p) {
  return async (url, options) => {
    if (
      options?.method === 'POST' &&
      /\/deployments$/u.test(new URL(url).pathname) &&
      p.state.deploymentWrites.length === 1
    )
      await new Promise((resolve) => setTimeout(resolve, PREFLIGHT_MS + 300));
    return p.fetcher(url, options);
  };
}

test('an allowed rollback still restores after the preflight deadline expired', async (t) => {
  const p = unhealthy(t);
  await assert.rejects(
    p.run({ preflightTimeoutMs: PREFLIGHT_MS, fetcher: lateSwitch(p) }),
    /rolled back to deployment/
  );
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
  assert.equal(p.state.active, oldId);
  assert.equal(receipt(p).rollbackResult.state, 'restored');
  assert.ok(p.state.floorCompares.length >= 1);
});

// Mutants of the publisher: each copy imports its siblings from this
// directory, so only the mutated line differs.
const mutantDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave1-guard-e2e-'));
test.after(() => fs.rmSync(mutantDir, { recursive: true, force: true }));
let mutantCount = 0;
async function mutantPublisher(from, to) {
  const file = 'wave1-native-production.mjs';
  const source = fs.readFileSync(path.join(HERE, file), 'utf8');
  assert.equal(source.split(from).length, 2, `mutation site must be unique`);
  const mutated = source
    .replace(from, to)
    .replace(
      /from '\.\/([^']+)'/gu,
      (_match, sibling) =>
        `from '${pathToFileURL(path.join(HERE, sibling)).href}'`
    );
  const copy = path.join(mutantDir, `m${(mutantCount += 1)}-${file}`);
  fs.writeFileSync(copy, mutated);
  return (await import(pathToFileURL(copy).href)).main;
}

const GUARD_SITE = 'const guard = floor.recordedGuard(env, record);';

test('mutant publisher with an always-allowing guard rolls an unsigned pre-image back', async (t) => {
  const main = await mutantPublisher(
    GUARD_SITE,
    'const guard = async () => {};'
  );
  const p = unhealthy(t, (state) => {
    state.rollbackSigner = false;
  });
  await assert.rejects(p.run({ main }));
  assert.deepEqual(p.state.deploymentWrites, [stage, switched, serving]);
});
