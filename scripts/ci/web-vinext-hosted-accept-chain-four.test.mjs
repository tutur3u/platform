import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAIN_CHECKS } from './web-vinext-hosted-accept-chain.mjs';
import { deployment } from './web-vinext-hosted-provider.fixture.mjs';
import { OTHER, serving } from './web-vinext-hosted-accept.fixture.mjs';
import {
  C,
  chain3Fixture,
  chain3ModuleReads,
  chain3Seals,
  FIFTH,
  FOURTH,
  L1,
  L2,
  OLDEST_RUN,
  oneByte,
  refusal3,
  SEALS,
} from './web-vinext-hosted-accept-chain-three.fixture.mjs';

// Four versions above serving: three leftovers and the candidate a failed
// publish left on top. The top two come from the dispatch seal, so the listed
// seals stay three distinct runs while two elements share one.

const IDS = [L1, L2, C, FOURTH];

/** Every check holds except `failing`, and no module bytes were read. */
function refusedBeforeModules(evidence, failing, label) {
  assert.equal(evidence.accepted, false, label);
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

test('a changed module byte in either dispatch-seal element refuses the chain', async (t) => {
  for (const id of [C, FOURTH]) {
    const reads = chain3ModuleReads((readId, result) => {
      if (readId === id) oneByte(result, 'index.mjs');
    }, IDS);
    const evidence = await refusal3(chain3Fixture(t, { ids: IDS, reads }));
    assert.equal(evidence.accepted, false, id);
    for (const check of CHAIN_CHECKS)
      assert.equal(evidence.checks[check], check !== 'moduleBytes', check);
    assert.equal(evidence.modules[IDS.indexOf(id)].differing, 1, id);
  }
});

test('a four-version chain with a gap below the top is refused as not contiguous', async (t) => {
  const evidence = await refusal3(
    chain3Fixture(t, {
      ids: IDS,
      named: `${L2}+${C}+${FOURTH}`,
    })
  );
  assert.deepEqual(evidence.chain, [L2, C, FOURTH]);
  refusedBeforeModules(evidence, ['contiguous', 'latest'], 'gap');
});

test('a reordered four-version chain is refused', async (t) => {
  const evidence = await refusal3(
    chain3Fixture(t, { ids: IDS, named: [FOURTH, C, L2, L1].join('+') })
  );
  assert.equal(evidence.accepted, false);
  assert.equal(evidence.checks.contiguous, false);
  assert.equal(evidence.checks.latest, false);
  assert.equal(evidence.checks.moduleBytes, false);
});

test('a version above the named chain is refused as not the latest', async (t) => {
  const evidence = await refusal3(
    chain3Fixture(t, { ids: IDS, named: `${L1}+${L2}+${C}` })
  );
  assert.deepEqual(evidence.chain, [L1, L2, C]);
  assert.equal(evidence.accepted, false);
  assert.equal(evidence.checks.latest, false);
  assert.equal(evidence.checks.moduleBytes, false);
});

test('a four-version chain element referenced by any deployment is refused', async (t) => {
  for (const id of IDS) {
    for (const percentage of [0, 100]) {
      const fixture = chain3Fixture(t, { ids: IDS });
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
      refusedBeforeModules(
        await refusal3(fixture),
        'undeployed',
        `${id} at ${percentage}%`
      );
    }
  }
});

test('a listed dispatch seal is required for both elements built from it', async (t) => {
  const seals = chain3Seals(['oldest', 'middle']);
  const evidence = await refusal3(chain3Fixture(t, { ids: IDS, seals }));
  assert.equal(evidence.accepted, false);
  assert.equal(evidence.checks.sealTag, false);
  assert.equal(evidence.checks.buildMessage, false);
  assert.equal(evidence.checks.moduleBytes, false);
  assert.deepEqual(evidence.seals, [
    OLDEST_RUN,
    SEALS.middle.runId,
    null,
    null,
  ]);
});

test('a fifth version is refused even with every other check holding', async (t) => {
  const ids = [...IDS, FIFTH];
  const evidence = await refusal3(chain3Fixture(t, { ids }));
  refusedBeforeModules(evidence, 'named', 'fifth version');
});
