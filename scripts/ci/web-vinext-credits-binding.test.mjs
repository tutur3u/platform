import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  boundCreditsId,
  CREDITS_BINDING,
  creditsUpload,
  emittedCreditsId,
  sealedCreditsId,
  updateCreditsBinding,
} from './web-vinext-credits-binding.mjs';
import {
  assertCandidate,
  assertSettingsProjection,
} from './web-vinext-hosted-candidate.mjs';
import {
  current,
  NEXT,
  ORPHAN,
  PRIOR,
  providerFixture,
  scriptSettings,
  settingsFor,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';

const ID = '0123456789abcdef0123456789abcdef';
const OTHER = 'f'.repeat(32);
const CORE = 'api-core';
const REGION = 'aws:ap-southeast-1';
const REFUSED = /Credits binding refused/u;
const CHANGED = /Credits binding would change/u;
const emitted = (id = ID) => ({
  [CREDITS_BINDING]: { type: 'hyperdrive', id },
});
const bound = (id = ID) => ({ name: CREDITS_BINDING, type: 'hyperdrive', id });

const core = (id, number, sha, digest, edit = () => {}) => {
  const next = version(id, number, sha, {
    'workers/message': `vinext ${CORE} ${sha}`,
    'workers/tag': digest,
    'workers/triggered_by': 'version_upload',
  });
  edit(next.resources.bindings);
  return next;
};
const serving = (edit) => core(current.id, 76, PRIOR, 'a'.repeat(64), edit);

test('a build emits the binding on api-core with a Hyperdrive id, or not at all', () => {
  assert.equal(emittedCreditsId(CORE, {}), undefined);
  assert.equal(emittedCreditsId('dashboard', {}), undefined);
  assert.equal(emittedCreditsId(CORE, emitted()), ID);
  for (const [family, env] of [
    ['api-ops', emitted()],
    ['dashboard', emitted()],
    [CORE, emitted('0'.repeat(32))],
    [CORE, emitted('A'.repeat(32))],
    [CORE, emitted(`${ID}0`)],
    [CORE, emitted([ID])],
    [CORE, { [CREDITS_BINDING]: null }],
    [CORE, { [CREDITS_BINDING]: false }],
    [CORE, { [CREDITS_BINDING]: { type: 'text', value: ID } }],
    [CORE, { [CREDITS_BINDING]: { type: 'secret' } }],
    [
      CORE,
      {
        [CREDITS_BINDING]: {
          type: 'hyperdrive',
          id: ID,
          localConnectionString: 'postgres://reader@localhost/db',
        },
      },
    ],
  ])
    assert.throws(() => emittedCreditsId(family, env), REFUSED);
});

test('the sealed id comes from the sealed Worker config', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'credits-seal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const worker = join(dir, 'output/v1/workers/default');
  mkdirSync(worker, { recursive: true });
  const write = (env) =>
    writeFileSync(join(worker, 'worker.config.json'), JSON.stringify({ env }));
  write(emitted());
  assert.equal(sealedCreditsId(CORE, dir), ID);
  assert.throws(() => sealedCreditsId('api-ops', dir), REFUSED);
  write({});
  assert.equal(sealedCreditsId(CORE, dir), undefined);
});

test('a bound id never changes and other bindings are untouched', () => {
  const site = { SITE: { name: 'SITE', type: 'plain_text', text: 'x' } };
  assert.deepEqual(updateCreditsBinding({ ...site }, CORE, ID), {
    ...site,
    [CREDITS_BINDING]: bound(),
  });
  assert.deepEqual(updateCreditsBinding({ ...site }, CORE, undefined), site);
  const live = { [CREDITS_BINDING]: bound() };
  assert.deepEqual(updateCreditsBinding({ ...live }, CORE, ID), live);
  assert.throws(() => updateCreditsBinding({ ...live }, CORE, OTHER), CHANGED);
  assert.throws(() => updateCreditsBinding({}, 'api-ops', ID), REFUSED);
  assert.throws(
    () => boundCreditsId(CORE, { [CREDITS_BINDING]: { ...bound(), extra: 1 } }),
    REFUSED
  );
  assert.deepEqual(
    creditsUpload(CORE, CREDITS_BINDING, emitted()[CREDITS_BINDING], bound()),
    [{ binding: CREDITS_BINDING, id: ID }]
  );
  assert.throws(
    () =>
      creditsUpload(
        CORE,
        CREDITS_BINDING,
        emitted()[CREDITS_BINDING],
        bound(OTHER)
      ),
    CHANGED
  );
  assert.throws(
    () => creditsUpload(CORE, 'OTHER_DB', emitted()[CREDITS_BINDING], bound()),
    /Unsupported emitted binding type/u
  );
});

test('a candidate may add only the sealed binding', () => {
  const digest = 'd'.repeat(64);
  const target = {
    family: CORE,
    digest,
    seal: { sha: NEXT },
    creditsHyperdriveId: ID,
  };
  const before = { version: serving(), sha: PRIOR };
  const candidate = (edit) =>
    core('00000000-0000-4000-8000-000000000003', 78, NEXT, digest, edit);
  const PARITY = /Version binding parity failed/u;
  assertCandidate(
    target,
    before,
    candidate((list) => list.push(bound()))
  );
  for (const edit of [
    () => {},
    (list) => list.push(bound(OTHER)),
    (list) => list.push(bound(), { ...bound(), name: 'OTHER_DB' }),
    (list) => list.push(bound(), { name: 'X', type: 'secret_text' }),
  ])
    assert.throws(
      () => assertCandidate(target, before, candidate(edit)),
      PARITY
    );
  assert.throws(
    () =>
      assertCandidate(
        { ...target, creditsHyperdriveId: undefined },
        before,
        candidate((list) => list.push(bound()))
      ),
    PARITY
  );
});

test('an inactive upload may carry the binding, and only as api-core emits it', () => {
  const project = (entry) => {
    const projected = core(
      '00000000-0000-4000-8000-000000000002',
      77,
      ORPHAN,
      'b'.repeat(64),
      (list) => list.push(entry)
    );
    return assertSettingsProjection({
      family: CORE,
      current: serving(),
      currentSha: PRIOR,
      projected,
      settings: settingsFor(projected),
      scriptSettings,
    });
  };
  assert.equal(project(bound()), ORPHAN);
  assert.throws(() => project(bound('X'.repeat(32))), REFUSED);
  assert.throws(
    () => project({ ...bound(), name: 'OTHER_DB' }),
    /Version binding parity failed/u
  );
});

/** The api-core publisher against `live` bindings and an emitted env. */
function publisher(t, { live, env = {}, creditsHyperdriveId }) {
  const baseline = serving(live);
  const fixture = providerFixture(t, {
    baseline,
    family: CORE,
    placement: { region: REGION },
    emittedEnv: env,
    creditsHyperdriveId,
  });
  fixture.beforeUpload.set(
    'settings',
    settingsFor(baseline, (settings) => {
      settings.placement = { mode: 'targeted', region: REGION };
    })
  );
  return fixture;
}

test('the publisher binds the sealed Hyperdrive on its first upload and keeps it', async (t) => {
  for (const live of [undefined, (list) => list.push(bound())]) {
    const { provider, target } = publisher(t, {
      live,
      env: emitted(),
      creditsHyperdriveId: ID,
    });
    const { config } = await provider.snapshot(target);
    assert.deepEqual(config.hyperdrive, [{ binding: CREDITS_BINDING, id: ID }]);
  }
  const { provider, target } = publisher(t, {});
  assert.equal((await provider.snapshot(target)).config.hyperdrive, undefined);
});

test('the publisher refuses to drop, swap or add any other binding', async (t) => {
  const NAMES = /Binding names would change/u;
  for (const [options, message] of [
    [{ live: (list) => list.push(bound()) }, NAMES],
    [
      {
        live: (list) => list.push(bound(OTHER)),
        env: emitted(),
        creditsHyperdriveId: ID,
      },
      CHANGED,
    ],
    [{ env: emitted() }, NAMES],
    [{ env: { OTHER_DB: emitted()[CREDITS_BINDING] } }, NAMES],
    [{ env: { EXTRA: { type: 'text', value: 'x' } } }, NAMES],
  ]) {
    const { provider, target } = publisher(t, options);
    await assert.rejects(provider.snapshot(target), message);
  }
});
