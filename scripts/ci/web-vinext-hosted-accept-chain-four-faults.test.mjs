import assert from 'node:assert/strict';
import test from 'node:test';
import {
  C,
  FOURTH,
  L1,
  L2,
  source3,
  sourceRefusal3,
} from './web-vinext-hosted-accept-chain-three.fixture.mjs';

// Each structural check must hold for every element of a four-version chain,
// so a fault on either of the two dispatch-seal elements refuses it.

const IDS = [L1, L2, C, FOURTH];
const FAULTS = {
  contiguous: (version) => {
    version.number += 1;
  },
  sameUploader: (version) => {
    version.metadata.author_id = 'f'.repeat(32);
  },
  sealTag: (version) => {
    version.annotations['workers/tag'] = 'f'.repeat(64);
  },
  buildMessage: (version) => {
    version.annotations['workers/message'] = version.annotations[
      'workers/message'
    ].replace(/^vinext \S+/u, 'vinext other');
  },
  createdInWindow: (version) => {
    version.metadata.created_on = '2026-12-07T00:00:00Z';
  },
  settingsProjection: (version) => {
    version.resources.script_runtime.compatibility_date = '2000-01-01';
  },
};

test('the unfaulted four-version chain is accepted', async () => {
  assert.equal((await source3({ ids: IDS })).accepted, true);
});

for (const [check, fault] of Object.entries(FAULTS)) {
  for (const id of [C, FOURTH]) {
    test(`a ${check} fault on ${id === C ? 'the third' : 'the fourth'} version refuses the chain`, async () => {
      const evidence = await sourceRefusal3({
        ids: IDS,
        edit: (versions) => fault(versions[id]),
      });
      assert.equal(evidence.accepted, false);
      assert.equal(evidence.checks[check], false);
    });
  }
}
