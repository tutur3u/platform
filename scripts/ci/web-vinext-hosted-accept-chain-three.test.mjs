import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAIN_CHECKS } from './web-vinext-hosted-accept-chain.mjs';
import {
  deployment,
  settingsFor,
  STAMP,
} from './web-vinext-hosted-provider.fixture.mjs';
import { OTHER, serving } from './web-vinext-hosted-accept.fixture.mjs';
import {
  bindingNamed,
  stampOf,
} from './web-vinext-hosted-accept-chain.fixture.mjs';
import {
  C,
  chain3Fixture,
  chain3ModuleReads,
  chain3Seals,
  DISPATCH_RUN,
  element3,
  exactCounts,
  FIFTH,
  FOURTH,
  L1,
  L2,
  OLDEST_RUN,
  oneByte,
  refusal3,
  SEALS,
  sourceRefusal3,
} from './web-vinext-hosted-accept-chain-three.fixture.mjs';

// A chain of three versions from three different seals, with the top built
// from the dispatch seal and the live public settings projecting it alone.

const allTrue = Object.fromEntries(CHAIN_CHECKS.map((name) => [name, true]));

/** Every check holds except `failing`, and no module bytes were read. */
function refusedBeforeModules(evidence, failing, label) {
  assert.equal(evidence.accepted, false, label);
  for (const name of [failing].flat())
    assert.ok(CHAIN_CHECKS.includes(name), name);
  for (const name of CHAIN_CHECKS)
    assert.equal(
      evidence.checks[name],
      ![failing].flat().includes(name) && name !== 'moduleBytes',
      `${label}: ${name}`
    );
  assert.ok(
    evidence.modules.every((entry) => entry === null),
    label
  );
}

test('snapshot accepts three versions from three seals, the top from the dispatch seal', async (t) => {
  const fixture = chain3Fixture(t);
  const [l1, l2, c] = [L1, L2, C].map((id) => fixture.versions[id]);
  const tags = [l1, l2, c].map((v) => v.annotations['workers/tag']);
  assert.equal(new Set(tags).size, 3);
  assert.equal(new Set([l1, l2, c].map(stampOf)).size, 3);
  const live = fixture.beforeUpload.get('settings');
  assert.deepEqual(live.annotations, c.annotations);
  assert.notDeepEqual(live.annotations, l1.annotations);
  assert.notDeepEqual(live.annotations, l2.annotations);
  const before = await fixture.provider.snapshot(fixture.target);
  assert.equal(before.latestId, C);
  const evidence = before.acceptedLeftover;
  assert.equal(evidence.accepted, true);
  assert.equal(evidence.version, C);
  assert.deepEqual(evidence.chain, [L1, L2, C]);
  assert.deepEqual(evidence.checks, allTrue);
  assert.deepEqual(evidence.seals, [
    OLDEST_RUN,
    SEALS.middle.runId,
    DISPATCH_RUN,
  ]);
  assert.equal(new Set(evidence.seals).size, 3);
  assert.deepEqual(evidence.window.sealRunCreatedAt, [
    SEALS.oldest.createdAt,
    SEALS.middle.createdAt,
    SEALS.dispatch.createdAt,
  ]);
  assert.deepEqual(evidence.modules, exactCounts());
  assert.equal(evidence.modules.length, 3);
});

/** One byte changed in `id`'s module `name`; only moduleBytes fails. */
async function oneByteRefusal(t, id, name) {
  const reads = chain3ModuleReads((readId, result) => {
    if (readId === id) oneByte(result, name);
  });
  const evidence = await refusal3(chain3Fixture(t, { reads }));
  assert.equal(evidence.accepted, false);
  for (const check of CHAIN_CHECKS)
    assert.equal(evidence.checks[check], check !== 'moduleBytes', check);
  // All three module sets are read once the structural checks hold.
  const counts = exactCounts();
  counts[[L1, L2, C].indexOf(id)].differing = 1;
  assert.deepEqual(evidence.modules, counts);
}

test('one changed module byte in the bottom element refuses the chain', (t) =>
  oneByteRefusal(t, L1, 'lib.mjs'));

test('one changed module byte in the middle element refuses the chain', (t) =>
  oneByteRefusal(t, L2, 'chunk.mjs'));

test('one changed module byte in the top element refuses the chain', (t) =>
  oneByteRefusal(t, C, 'index.mjs'));

test('a gap below the named chain is refused as not contiguous', async (t) => {
  // L1 sits above serving but only [L2, C] is named.
  const evidence = await refusal3(
    chain3Fixture(t, { present: [L1, L2, C], named: `${L2}+${C}` })
  );
  assert.deepEqual(evidence.chain, [L2, C]);
  refusedBeforeModules(evidence, ['contiguous', 'latest'], 'gap');
});

test('a reversed three-version chain is refused', async (t) => {
  const evidence = await refusal3(
    chain3Fixture(t, { named: `${C}+${L2}+${L1}` })
  );
  assert.deepEqual(evidence.chain, [C, L2, L1]);
  assert.equal(evidence.accepted, false);
  assert.equal(evidence.checks.contiguous, false);
  assert.equal(evidence.checks.latest, false);
  assert.equal(evidence.checks.createdInWindow, false);
  assert.equal(evidence.checks.moduleBytes, false);
  assert.deepEqual(evidence.modules, [null, null, null]);
});

test('snapshot accepts four versions when the top two come from the dispatch seal', async (t) => {
  const ids = [L1, L2, C, FOURTH];
  const fixture = chain3Fixture(t, { ids });
  const before = await fixture.provider.snapshot(fixture.target);
  assert.equal(before.latestId, FOURTH);
  const evidence = before.acceptedLeftover;
  assert.equal(evidence.accepted, true);
  assert.deepEqual(evidence.chain, ids);
  assert.deepEqual(evidence.checks, allTrue);
  assert.deepEqual(evidence.modules, exactCounts(ids));
});

test('a fifth version is refused by the chain cap alone', async (t) => {
  const ids = [L1, L2, C, FOURTH, FIFTH];
  const evidence = await refusal3(chain3Fixture(t, { ids }));
  assert.deepEqual(evidence.chain, ids);
  refusedBeforeModules(evidence, 'named', 'fifth version');
  assert.equal(evidence.modules.length, 5);
});

test('a three-version chain element referenced by any deployment is refused', async (t) => {
  for (const id of [L1, L2, C]) {
    for (const percentage of [0, 100]) {
      const fixture = chain3Fixture(t);
      const versions =
        percentage === 100
          ? [{ version_id: id, percentage }]
          : [
              { version_id: serving.id, percentage: 100 },
              { version_id: id, percentage },
            ];
      fixture.beforeUpload.set('deployments', {
        deployments: [structuredClone(deployment), { id: OTHER, versions }],
      });
      const label = `${id} at ${percentage}%`;
      refusedBeforeModules(await refusal3(fixture), 'undeployed', label);
    }
  }
});

const otherStamp = { [L1]: SEALS.middle.sha, [L2]: SEALS.dispatch.sha };
otherStamp[C] = SEALS.oldest.sha;
const ELEMENT_FAULTS = {
  'binding name differs from serving': (v) =>
    (bindingNamed(v, 'SITE').name = 'SITE_URL'),
  'binding type differs from serving': (v) =>
    (bindingNamed(v, 'SITE').type = 'secret_text'),
  'stamp binding belongs to another seal': (v) =>
    (bindingNamed(v, STAMP).text = otherStamp[v.id].slice(0, 12)),
  'annotations carry an extra key': (v) =>
    (v.annotations['workers/alias'] = 'x'),
};

test('a projection fault on the bottom, middle or top fails settingsProjection', async () => {
  for (const id of [L1, L2, C]) {
    for (const [label, fault] of Object.entries(ELEMENT_FAULTS)) {
      const evidence = await sourceRefusal3({
        edit: (versions) => fault(versions[id]),
        // The live settings follow an edited top, so only serving parity and
        // the element's own seal can refuse it.
        settings: id === C ? undefined : settingsFor(element3(C)),
      });
      refusedBeforeModules(evidence, 'settingsProjection', `${id} ${label}`);
    }
  }
});

test('snapshot refuses a projection fault on the bottom or middle element', async (t) => {
  for (const id of [L1, L2]) {
    for (const [label, fault] of Object.entries(ELEMENT_FAULTS)) {
      const evidence = await refusal3(
        chain3Fixture(t, { edit: (versions) => fault(versions[id]) })
      );
      refusedBeforeModules(evidence, 'settingsProjection', `${id} ${label}`);
    }
  }
});

test('the top must equal the live public settings while lower elements need not', async () => {
  const drifts = {
    'settings project the middle': settingsFor(element3(L2)),
    'settings project the bottom': settingsFor(element3(L1)),
    'settings carry another binding value': settingsFor(element3(C), (s) => {
      s.bindings.find(({ name }) => name === 'SITE').text =
        'https://example.com';
    }),
  };
  for (const [label, settings] of Object.entries(drifts)) {
    const evidence = await sourceRefusal3({ settings });
    refusedBeforeModules(evidence, 'settingsProjection', label);
  }
});

test('three named versions with the dispatch seal left unlisted are refused by the seal checks', async (t) => {
  const seals = chain3Seals(['oldest', 'middle']);
  const evidence = await refusal3(chain3Fixture(t, { seals }));
  assert.equal(evidence.accepted, false);
  assert.equal(evidence.checks.sealTag, false);
  assert.equal(evidence.checks.buildMessage, false);
  assert.equal(evidence.checks.moduleBytes, false);
  assert.deepEqual(evidence.seals, [OLDEST_RUN, SEALS.middle.runId, null]);
  assert.deepEqual(evidence.modules, [null, null, null]);
});

test('each element is proven against its own seal, not the dispatch seal', async () => {
  for (const id of [L1, L2]) {
    const evidence = await sourceRefusal3({
      edit: (versions) => {
        versions[id].annotations['workers/tag'] = SEALS.dispatch.digest;
      },
    });
    assert.equal(evidence.checks.sealTag, false, id);
  }
});

test('a version-number gap at the middle or top of the chain is refused as not contiguous', async (t) => {
  // The listing still shows exactly the chain above serving; only the
  // numbers skip, as when a version between them no longer exists.
  const gaps = {
    middle: (versions) => {
      versions[L2].number += 1;
      versions[C].number += 1;
    },
    top: (versions) => {
      versions[C].number += 1;
    },
    // Only the middle element is out of sequence; the bottom and top keep
    // their own numbers.
    'middle alone': (versions) => {
      versions[L2].number += 1;
    },
  };
  for (const [label, edit] of Object.entries(gaps)) {
    const evidence = await refusal3(chain3Fixture(t, { edit }));
    assert.deepEqual(evidence.chain, [L1, L2, C], label);
    refusedBeforeModules(evidence, 'contiguous', `${label} gap`);
  }
});

test('an element created before its own seal run is refused, the top included', async (t) => {
  // Each time stays after the element below it and before this run started,
  // so only the element's own seal-run bound fails.
  const early = {
    'top before the dispatch seal run': [C, '2026-12-08T03:20:00Z'],
    'middle before its seal run': [L2, '2026-12-08T01:30:00Z'],
    'bottom before its seal run': [L1, '2026-12-07T18:30:00Z'],
  };
  for (const [label, [id, createdOn]] of Object.entries(early)) {
    const evidence = await refusal3(
      chain3Fixture(t, {
        edit: (versions) => (versions[id].metadata.created_on = createdOn),
      })
    );
    refusedBeforeModules(evidence, 'createdInWindow', label);
  }
  assert.ok(
    Date.parse('2026-12-08T03:20:00Z') < Date.parse(SEALS.dispatch.createdAt)
  );
});
