import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertLeftoverSource,
  CHAIN_CHECKS,
} from './web-vinext-hosted-accept-chain.mjs';
import { assertSettingsProjection } from './web-vinext-hosted-candidate.mjs';
import {
  deployment,
  FAMILY,
  header,
  MODULE_BYTES,
  NEXT,
  PRIOR,
  scriptSettings,
  settingsFor,
  STAMP,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  DIGEST,
  OTHER,
  REFUSED,
  SEAL_RUN,
  serving,
} from './web-vinext-hosted-accept.fixture.mjs';
import {
  bindingNamed,
  BOTTOM,
  CHAIN,
  CHAIN_WINDOW,
  chainFixture,
  chainModuleReads,
  chainSeals,
  element,
  refusal,
  RUN_STARTED,
  SEAL_CREATED,
  SECOND_CHUNK_BYTES,
  SECOND_RUN,
  SECOND_SEAL,
  SECOND_SEAL_CREATED,
  SECOND_SHA,
  stampOf,
  TOP,
} from './web-vinext-hosted-accept-chain.fixture.mjs';

// A chain whose bottom comes from the first seal and whose top comes from a
// later seal: different build sha, tag, stamp binding and module set.

const ONE_BYTE = MODULE_BYTES.replace(';', ',');
const ONE_CHUNK_BYTE = SECOND_CHUNK_BYTES.replace('2', '3');
assert.equal(ONE_BYTE.length, MODULE_BYTES.length);
assert.equal(ONE_CHUNK_BYTE.length, SECOND_CHUNK_BYTES.length);
const base64 = (text) => Buffer.from(text).toString('base64');
const BOTTOM_COUNTS = { expected: 2, live: 2, missing: 0, extra: 0 };
const TOP_COUNTS = { expected: 3, live: 3, missing: 0, extra: 0 };
const topElement = (edit) => element(TOP, edit, SECOND_SEAL);
const otherSha = { bottom: SECOND_SHA, top: NEXT };
const SETTINGS_DRIFT = /settings drift|settings differ/u;

/** Every check holds except `failing`, and no module bytes were read. */
function refusedBeforeModules(evidence, failing, label) {
  assert.equal(evidence.accepted, false, label);
  for (const name of CHAIN_CHECKS)
    assert.equal(
      evidence.checks[name],
      name !== failing && name !== 'moduleBytes',
      `${label}: ${name}`
    );
  assert.deepEqual(evidence.modules, [null, null], label);
}

/** Every check holds except `moduleBytes`. */
function onlyModuleBytesFails(evidence, label) {
  assert.equal(evidence.accepted, false, label);
  for (const name of CHAIN_CHECKS)
    assert.equal(
      evidence.checks[name],
      name !== 'moduleBytes',
      `${label}: ${name}`
    );
}

// assertLeftoverSource with the readbacks the provider passes, so a fault on
// the top element reaches the chain checks instead of the provider's own
// latest-upload projection, which runs first in snapshot.
function source({
  bottom = element(BOTTOM),
  top = topElement(),
  settings,
  named = CHAIN,
  reads = chainModuleReads(() => {}, { second: true }),
} = {}) {
  const versions = { [BOTTOM]: bottom, [TOP]: top };
  return assertLeftoverSource({
    named,
    leftoverSeals: chainSeals({ second: true }),
    target: { family: FAMILY, digest: DIGEST, seal: { sha: NEXT } },
    window: CHAIN_WINDOW,
    current: structuredClone(serving),
    currentSha: PRIOR,
    projected: top,
    settings: settings ?? settingsFor(top),
    scriptSettings,
    history: [structuredClone(deployment)],
    readVersion: async (id) => structuredClone(versions[id]),
    recent: async (count) => ({
      items: [TOP, BOTTOM, serving.id].slice(0, count).map((id) => ({ id })),
    }),
    readModules: async (id) => structuredClone(reads[`${id}?include=modules`]),
  });
}

const sourceRefusal = (options) =>
  source(options).then(
    () => assert.fail('the chain was accepted'),
    (error) => {
      assert.match(error.message, REFUSED);
      return error.leftoverAcceptance;
    }
  );

test('snapshot accepts a chain built from two different seals', async (t) => {
  const fixture = chainFixture(t, { second: true });
  const { bottom, top } = fixture;
  assert.notEqual(
    bottom.annotations['workers/tag'],
    top.annotations['workers/tag']
  );
  assert.notEqual(stampOf(bottom), stampOf(top));
  assert.equal(stampOf(top), SECOND_SHA.slice(0, 12));
  const live = fixture.beforeUpload.get('settings');
  assert.deepEqual(live.annotations, top.annotations);
  assert.notDeepEqual(live.annotations, bottom.annotations);
  const before = await fixture.provider.snapshot(fixture.target);
  assert.equal(before.latestId, TOP);
  const evidence = before.acceptedLeftover;
  assert.equal(evidence.accepted, true);
  assert.deepEqual(evidence.chain, [BOTTOM, TOP]);
  assert.deepEqual(evidence.seals, [SEAL_RUN, SECOND_RUN]);
  assert.notEqual(SEAL_RUN, SECOND_RUN);
  assert.deepEqual(
    evidence.checks,
    Object.fromEntries(CHAIN_CHECKS.map((name) => [name, true]))
  );
  assert.deepEqual(evidence.window.sealRunCreatedAt, [
    SEAL_CREATED,
    SECOND_SEAL_CREATED,
  ]);
  assert.equal(evidence.window.runStartedAt, RUN_STARTED);
  assert.deepEqual(evidence.modules, [
    { ...BOTTOM_COUNTS, differing: 0 },
    { ...TOP_COUNTS, differing: 0 },
  ]);
});

test('the two-seal chain is refused when one module byte differs in either element', async (t) => {
  const cases = {
    bottom: {
      edit: (id, result) => {
        if (id === BOTTOM) result.modules[0].content_base64 = base64(ONE_BYTE);
      },
      modules: [
        { ...BOTTOM_COUNTS, differing: 1 },
        { ...TOP_COUNTS, differing: 0 },
      ],
    },
    top: {
      edit: (id, result) => {
        const chunk = result.modules.find(({ name }) => name === 'chunk.mjs');
        if (id === TOP) chunk.content_base64 = base64(ONE_CHUNK_BYTE);
      },
      modules: [
        { ...BOTTOM_COUNTS, differing: 0 },
        { ...TOP_COUNTS, differing: 1 },
      ],
    },
  };
  for (const [label, { edit, modules }] of Object.entries(cases)) {
    const reads = chainModuleReads(edit, { second: true });
    const error = await refusal(chainFixture(t, { second: true, reads }));
    assert.match(error.message, REFUSED, label);
    onlyModuleBytesFails(error.leftoverAcceptance, label);
    assert.deepEqual(error.leftoverAcceptance.modules, modules, label);
  }
});

const buildRule = (v) =>
  v.resources.script_runtime.assets.headers.rules['/*'].set;

// Faults on one element that must fail its projection against serving and
// its own seal. `other` is the sha of the other seal in the chain.
const ELEMENT_FAULTS = {
  'binding type differs from serving': (v) =>
    (bindingNamed(v, 'SITE').type = 'secret_text'),
  'binding name differs from serving': (v) =>
    (bindingNamed(v, 'SITE').name = 'SITE_URL'),
  'stamp binding is the other seal stamp': (v, other) =>
    (bindingNamed(v, STAMP).text = other.slice(0, 12)),
  'annotations carry an extra key': (v) =>
    (v.annotations['workers/alias'] = 'x'),
  'runtime compatibility flags differ': (v) =>
    (v.resources.script_runtime.compatibility_flags = ['nodejs_compat']),
  'secret binding renamed': (v) =>
    (bindingNamed(v, 'TOKEN').name = 'TOKEN_NEXT'),
  'secret binding type differs': (v) =>
    (bindingNamed(v, 'TOKEN').type = 'plain_text'),
  'build header names the other seal': (v, other) =>
    (buildRule(v)['x-tuturuuu-build'] = other),
  'raw headers keep the serving build': (v) =>
    (v.resources.script_runtime.assets.raw_headers = header(PRIOR)),
};

test('the unedited two-seal chain is accepted through assertLeftoverSource', async () => {
  const evidence = await source();
  assert.equal(evidence.accepted, true);
  assert.deepEqual(evidence.seals, [SEAL_RUN, SECOND_RUN]);
});

test('a projection fault on either element of the two-seal chain fails settingsProjection', async () => {
  for (const [label, fault] of Object.entries(ELEMENT_FAULTS)) {
    const bottom = await sourceRefusal({
      bottom: element(BOTTOM, (v) => fault(v, otherSha.bottom)),
    });
    refusedBeforeModules(bottom, 'settingsProjection', `bottom ${label}`);
    const top = await sourceRefusal({
      top: topElement((v) => fault(v, otherSha.top)),
    });
    refusedBeforeModules(top, 'settingsProjection', `top ${label}`);
  }
});

test('snapshot refuses a projection fault on the bottom of the two-seal chain', async (t) => {
  for (const [label, fault] of Object.entries(ELEMENT_FAULTS)) {
    const error = await refusal(
      chainFixture(t, {
        second: true,
        edit: ({ bottom }) => fault(bottom, otherSha.bottom),
      })
    );
    assert.match(error.message, REFUSED, label);
    refusedBeforeModules(error.leftoverAcceptance, 'settingsProjection', label);
  }
});

test('snapshot refuses a projection fault on the top before the chain checks', async (t) => {
  for (const [label, fault] of Object.entries(ELEMENT_FAULTS)) {
    const fixture = chainFixture(t, {
      second: true,
      edit: ({ top }) => fault(top, otherSha.top),
    });
    // The live settings show the faulty top, so only serving parity refuses.
    const error = await refusal(fixture);
    assert.equal(error.leftoverAcceptance, undefined, label);
    assert.doesNotMatch(error.message, REFUSED, label);
  }
});

test('the top element must still equal the live public settings', async (t) => {
  const bottom = element(BOTTOM);
  const top = topElement();
  const drifts = {
    'settings project the bottom': settingsFor(bottom),
    'settings carry another binding value': settingsFor(top, (settings) => {
      settings.bindings.find(({ name }) => name === 'SITE').text =
        'https://example.com';
    }),
    'settings carry the bottom annotations': settingsFor(top, (settings) => {
      settings.annotations = structuredClone(bottom.annotations);
    }),
  };
  for (const [label, settings] of Object.entries(drifts)) {
    const evidence = await sourceRefusal({ settings });
    refusedBeforeModules(evidence, 'settingsProjection', label);
  }
  const fixture = chainFixture(t, { second: true });
  fixture.beforeUpload.set('settings', settingsFor(fixture.bottom));
  const error = await refusal(fixture);
  assert.equal(error.leftoverAcceptance, undefined);
  assert.match(error.message, SETTINGS_DRIFT);
});

test('a reversed two-seal chain is refused', async (t) => {
  const error = await refusal(
    chainFixture(t, {
      second: true,
      options: { acceptLeftovers: { [FAMILY]: `${TOP}+${BOTTOM}` } },
    })
  );
  assert.match(error.message, REFUSED);
  const evidence = error.leftoverAcceptance;
  assert.deepEqual(evidence.chain, [TOP, BOTTOM]);
  assert.equal(evidence.accepted, false);
  assert.equal(evidence.checks.contiguous, false);
  assert.equal(evidence.checks.latest, false);
  assert.equal(evidence.checks.moduleBytes, false);
  assert.deepEqual(evidence.modules, [null, null]);
});

test('a two-seal chain element referenced by any deployment is refused', async (t) => {
  const referenced = {
    'bottom at 0% in an older split': [
      { version_id: serving.id, percentage: 100 },
      { version_id: BOTTOM, percentage: 0 },
    ],
    'top at 0% in an older split': [
      { version_id: serving.id, percentage: 100 },
      { version_id: TOP, percentage: 0 },
    ],
    'top at 100% in an older deployment': [
      { version_id: TOP, percentage: 100 },
    ],
  };
  for (const [label, versions] of Object.entries(referenced)) {
    const fixture = chainFixture(t, { second: true });
    fixture.beforeUpload.set('deployments', {
      deployments: [structuredClone(deployment), { id: OTHER, versions }],
    });
    const error = await refusal(fixture);
    assert.match(error.message, REFUSED, label);
    refusedBeforeModules(error.leftoverAcceptance, 'undeployed', label);
  }
});

test('the two-seal chain is refused when the top module set cannot be read', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const unreadable = {
    'missing read': (reads) => delete reads[`${TOP}?include=modules`],
    'empty read': (reads) => (reads[`${TOP}?include=modules`] = null),
    'read of another version': (reads) =>
      (reads[`${TOP}?include=modules`] = reads[`${BOTTOM}?include=modules`]),
  };
  for (const [label, edit] of Object.entries(unreadable)) {
    const reads = chainModuleReads(() => {}, { second: true });
    edit(reads);
    const error = await refusal(chainFixture(t, { second: true, reads }));
    assert.match(error.message, REFUSED, label);
    onlyModuleBytesFails(error.leftoverAcceptance, label);
    assert.deepEqual(error.leftoverAcceptance.modules, [null, null], label);
  }
});

test('a lower chain element passes the projection only when it is not the latest upload', () => {
  const bottom = element(BOTTOM);
  const project = (options) =>
    assertSettingsProjection({
      family: FAMILY,
      current: structuredClone(serving),
      currentSha: PRIOR,
      projected: bottom,
      settings: settingsFor(topElement()),
      scriptSettings,
      ...options,
    });
  assert.equal(project({ latest: false }), NEXT);
  assert.throws(() => project({ latest: true }), SETTINGS_DRIFT);
  assert.throws(() => project({}), SETTINGS_DRIFT);
  assert.equal(project({ settings: settingsFor(bottom) }), NEXT);
  const wrongStamp = element(BOTTOM, (v) => {
    bindingNamed(v, STAMP).text = SECOND_SHA.slice(0, 12);
  });
  assert.throws(
    () => project({ projected: wrongStamp, latest: false }),
    /Version binding parity failed/u
  );
});
