import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { receiptFixture } from './web-vinext-hosted-receipt-chain.fixture.mjs';
import {
  BOTTOM,
  TOP,
  SECOND_RUN,
} from './web-vinext-hosted-accept-chain.fixture.mjs';
import { CHAIN_CHECKS } from './web-vinext-hosted-accept-chain.mjs';
import { SEAL_RUN, serving } from './web-vinext-hosted-accept.fixture.mjs';
import {
  FAMILY,
  NEXT,
  settingsFor,
} from './web-vinext-hosted-provider.fixture.mjs';

test('two failed runs are proven without inputs, only the new upload is staged and promoted, repeat is a no-op', async (t) => {
  const f = receiptFixture(t);
  const assignments = [];
  let uploads = 0;
  const plan = { sha: NEXT, runId: '104', targets: [f.target] };
  const publish = (runIdentity) =>
    publishFamilies(plan, {
      runIdentity,
      directory: f.directory,
      receiptPath: join(f.directory, runIdentity + '.json'),
      checkPin() {},
      provider: {
        ...f.provider,
        smoke() {},
        upload: async (_, before) => {
          uploads++;
          assert.equal(before.latestId, TOP);
          return f.upload(before);
        },
        assign: async (_, expected, shares, _mark, callbacks) => {
          callbacks.onSending();
          assignments.push(shares);
          const result = {
            id:
              '00000000-0000-4000-8000-0000000000d' + (assignments.length + 1),
            versions: Object.entries(shares).map(
              ([version_id, percentage]) => ({ version_id, percentage })
            ),
          };
          assert.equal((await f.provider.active(FAMILY)).id, expected.id);
          f.afterUpload.set('deployments', { deployments: [result] });
          callbacks.onAccepted(result.id);
          return result;
        },
      },
    });
  const leg = (await publish('103')).families[FAMILY];
  assert.equal(leg.status, 'live');
  assert.equal(leg.candidateVersion, f.candidate.id);
  const proof = leg.leftoverAcceptance;
  assert.equal(proof.accepted, true);
  assert.deepEqual(proof.chain, [BOTTOM, TOP]);
  assert.deepEqual(proof.publishRuns, ['101', '102']);
  assert.deepEqual(proof.seals, [SEAL_RUN, SECOND_RUN]);
  for (const check of CHAIN_CHECKS)
    assert.equal(proof.checks[check], true, check);
  const calls = f.calls.length;
  const repeat = (await publish('105')).families[FAMILY];
  assert.equal(repeat.status, 'no-op');
  assert.equal(repeat.leftoverAcceptance, undefined);
  assert.equal(f.calls.length, calls);
  assert.deepEqual(f.verified, [SEAL_RUN, SECOND_RUN]);
  assert.equal(uploads, 1);
  assert.deepEqual(assignments, [
    { [serving.id]: 100, [f.candidate.id]: 0 },
    { [f.candidate.id]: 100 },
  ]);
});

test('a uniquely matched lost response is provable and repeated snapshots share the verified seals', async (t) => {
  const f = receiptFixture(t, ({ bottom }) => {
    bottom.leg.status = 'uploading';
    delete bottom.leg.candidateVersion;
  });
  for (let index = 0; index < 2; index++) {
    const before = await f.provider.snapshot(f.target);
    assert.deepEqual(before.acceptedLeftover.publishRuns, ['101', '102']);
  }
  assert.deepEqual(f.verified, [SEAL_RUN, SECOND_RUN]);
  assert.equal(
    f.calls.filter((path) => path.includes('/workflows/')).length,
    1
  );
});

async function refuse(
  f,
  pattern = /Cannot verify secret inheritance|Named leftover acceptance refused|Leftover seal refused/u
) {
  await assert.rejects(f.provider.snapshot(f.target), pattern);
  assert.equal(f.uploadRan(), false);
}

const faults = {
  'missing receipt': (u) => (u.missing = true),
  'unreadable receipt': (u) => (u.unreadable = true),
  'foreign workflow': (u) => (u.run.path = '.github/workflows/other.yaml'),
  'non-main branch': (u) => (u.run.head_branch = 'feature'),
  'successful run': (u) => (u.run.conclusion = 'success'),
  rerun: (u) => (u.run.run_attempt = 2),
  'another run identity': (u) => (u.receipt.runIdentity = '99'),
  'invalid receipt tag': (u) => (u.leg.sealSha256 = '0'.repeat(64)),
  'wrong receipt SHA': (u) => (u.receipt.sha = NEXT),
  'empty candidate ID': (u) => {
    u.leg.status = 'uploading';
    u.leg.candidateVersion = '';
  },
  'wrong tag': (u) => (u.version.annotations['workers/tag'] = '0'.repeat(64)),
  'wrong message': (u) =>
    (u.version.annotations['workers/message'] =
      'vinext ' + FAMILY + ' ' + NEXT),
  'wrong uploader': (u) => (u.version.metadata.author_id = 'other'),
  'outside receipt window': (u) => (u.receipt.finishedAt = u.receipt.startedAt),
  'before seal run': (u) => (u.createdAt = u.receipt.finishedAt),
  'wrong seal run': (u) =>
    (u.receipt.sealRunId = u.runId === SEAL_RUN ? SECOND_RUN : SEAL_RUN),
  'mismatched candidate': (u) => (u.leg.candidateVersion = serving.id),
  'wrong preimage': (u) => (u.leg.preimage.version = TOP),
  'wrong deployment': (u) => (u.leg.preimage.deployment = BOTTOM),
  'stage recorded': (u) => (u.leg.stageDeployment = TOP),
  'wrong phase': (u) => (u.leg.status = 'live'),
  'wrong module bytes': (u) => (u.read.modules[0].content_base64 = 'YQ=='),
  'tag and receipt disagree with attested seal': (u) => {
    u.leg.sealSha256 = '1'.repeat(64);
    u.version.annotations['workers/tag'] = u.leg.sealSha256;
  },
};
for (const position of ['bottom', 'top']) {
  for (const [name, edit] of Object.entries(faults)) {
    test(
      'automatic adoption refuses ' + position + ' with ' + name,
      async (t) => {
        const f = receiptFixture(t, (uploads) => edit(uploads[position]));
        await refuse(
          f,
          name === 'wrong message' && position === 'top'
            ? /candidate|parity/iu
            : undefined
        );
      }
    );
  }
}

test('a gap below the top refuses the chain', async (t) => {
  await refuse(receiptFixture(t, ({ bottom }) => bottom.version.number++));
});

test('five versions stop before listing or loading receipts', async (t) => {
  const f = receiptFixture(
    t,
    ({ top }) => (top.version.number = serving.number + 5)
  );
  await refuse(f);
  assert.deepEqual(f.calls, []);
});

test('an unlisted predecessor cannot be skipped', async (t) => {
  const f = receiptFixture(t);
  f.beforeUpload.set('versions?per_page=3', f.versions(TOP, BOTTOM, TOP));
  await refuse(f);
  assert.deepEqual(f.calls, []);
});

test('a deployment even at zero prevents adoption', async (t) => {
  const f = receiptFixture(t);
  const active = f.beforeUpload.get('deployments').deployments[0];
  f.beforeUpload.set('deployments', {
    deployments: [
      active,
      { id: TOP, versions: [{ version_id: BOTTOM, percentage: 0 }] },
    ],
  });
  await refuse(f);
});

test('secret name drift below the top refuses the chain', async (t) => {
  await refuse(
    receiptFixture(t, ({ bottom }) => {
      bottom.version.resources.bindings.find(
        ({ type }) => type === 'secret_text'
      ).name = 'OTHER';
    })
  );
});

test('live settings must project the top', async (t) => {
  const f = receiptFixture(t);
  f.beforeUpload.set('settings', settingsFor(f.bottom.version));
  await refuse(f, /settings drift|settings differ/u);
});

test('the current publish start bounds the chain', async (t) => {
  await refuse(
    receiptFixture(
      t,
      ({ config, top }) => (config.runStartedAt = top.receipt.startedAt)
    )
  );
});

test('a missing attestation or unrelated seal stops recovery', async (t) => {
  await refuse(
    receiptFixture(t, ({ bottom }) => (bottom.expired = true)),
    /seal unavailable/u
  );
  await refuse(
    receiptFixture(t, ({ config }) => (config.comparison = 'diverged'))
  );
});

function sharedSeal({ bottom, top }) {
  top.version = {
    ...structuredClone(bottom.version),
    id: TOP,
    metadata: top.version.metadata,
    number: top.version.number,
  };
  top.read.modules = bottom.read.modules;
  top.leg.sealSha256 = bottom.digest;
  top.receipt.sha = bottom.sha;
  top.receipt.sealRunId = bottom.runId;
}

test('two failed attempts at the same seal need only one attestation', async (t) => {
  const f = receiptFixture(t, sharedSeal);
  const before = await f.provider.snapshot(f.target);
  assert.deepEqual(before.acceptedLeftover.seals, [SEAL_RUN, SEAL_RUN]);
  assert.deepEqual(f.verified, [SEAL_RUN]);
});

test('one lost response cannot account for both versions', async (t) => {
  const f = receiptFixture(t, (uploads) => {
    sharedSeal(uploads);
    const { bottom, top } = uploads;
    bottom.leg.status = 'uploading';
    delete bottom.leg.candidateVersion;
    bottom.receipt.finishedAt = top.receipt.finishedAt;
    top.missing = true;
  });
  await refuse(f);
  assert.deepEqual(f.verified, []);
});

test('two valid matches for one upload are ambiguous', async (t) => {
  const f = receiptFixture(t, ({ config }) => (config.duplicate = true));
  await refuse(f);
  assert.deepEqual(f.verified, []);
});

test('three leftover seals total across named and automatic families is the limit', async (t) => {
  const f = receiptFixture(t, ({ config }) => {
    config.leftoverSeals = [
      { runId: '201', sha: '1'.repeat(40) },
      { runId: '202', sha: '2'.repeat(40) },
    ];
  });
  await refuse(f, /Leftover seal refused/u);
  assert.deepEqual(f.verified, []);
});

test('the latest listing must still agree after seal verification', async (t) => {
  const f = receiptFixture(t);
  const loadSeals = f.failedReceipts.loadSeals;
  f.failedReceipts.loadSeals = (receipts) => {
    const result = loadSeals(receipts);
    f.beforeUpload.set(
      'versions?per_page=3',
      f.versions(f.candidate.id, TOP, BOTTOM)
    );
    return result;
  };
  await refuse(f, /Named leftover acceptance refused/u);
  assert.deepEqual(f.verified, [SEAL_RUN, SECOND_RUN]);
});

test('each receipt must name its own seal even if both seals are verified', async (t) => {
  const f = receiptFixture(t, ({ bottom, top }) => {
    bottom.receipt.sealRunId = SECOND_RUN;
    top.receipt.sealRunId = SEAL_RUN;
  });
  await refuse(f, /Leftover seal refused/u);
  assert.deepEqual(f.verified, [SECOND_RUN, SEAL_RUN]);
});

test('a malformed seal run ID fails before any seal request', async (t) => {
  const f = receiptFixture(t, ({ bottom }) => {
    bottom.receipt.sealRunId = 'invalid';
  });
  await refuse(f, /Leftover seal refused/u);
  assert.ok(!f.calls.some((path) => path.includes('invalid')));
});
