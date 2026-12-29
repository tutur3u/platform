import assert from 'node:assert/strict';
import test from 'node:test';
import { failedRun } from './web-vinext-hosted-receipt.fixture.mjs';
import { serving } from './web-vinext-hosted-accept.fixture.mjs';
import { BOTTOM, TOP } from './web-vinext-hosted-accept-chain.fixture.mjs';
import { MESSAGE } from './web-vinext-hosted-candidate.mjs';
import {
  deployment,
  FAMILY,
  PRIOR,
} from './web-vinext-hosted-provider.fixture.mjs';
import { receiptFixture } from './web-vinext-hosted-receipt-chain.fixture.mjs';

function restoredFixture(t, modes, edit = () => {}) {
  const history = [deployment];
  const f = receiptFixture(t, (uploads) => {
    const extra = [];
    for (let i = 2; i < modes.length; i++) {
      const u = structuredClone(uploads.top);
      const id = '00000000-0000-4000-8000-0000000000c' + i;
      u.run.id = 200 + i;
      u.receipt.runIdentity = String(u.run.id);
      u.id = u.version.id = u.read.id = u.leg.candidateVersion = id;
      const time = Date.parse(u.version.metadata.created_on) + i * 10000;
      u.version.metadata.created_on = new Date(time).toISOString();
      u.version.number = serving.number + i + 1;
      u.receipt.startedAt = new Date(time - 1000).toISOString();
      u.receipt.finishedAt = new Date(time + 1000).toISOString();
      extra.push(u);
    }
    uploads.config.extra = extra;
    uploads.config.single = modes.length === 1;
    for (const [i, u] of [uploads.bottom, uploads.top, ...extra].entries()) {
      const mode = modes[i];
      u.leg.preimage.deployment = history[0].id;
      if (!mode) continue;
      const write = (phase, n, versions) => {
        const id = '00000000-0000-4000-8000-0000000000' + i + n;
        const tag = 'hosted vinext ' + phase + ' ' + u.run.id;
        history.unshift({
          id,
          versions,
          annotations: { [MESSAGE]: tag + ' ' + FAMILY + ' ' + u.sha },
        });
        return id;
      };
      const current = { version_id: serving.id, percentage: 100 };
      u.leg.stageDeployment = write('stage', 1, [
        current,
        { version_id: u.id, percentage: 0 },
      ]);
      if (mode !== 'stage') {
        u.leg.promoteDeployment = write('promote', 2, [
          { version_id: u.id, percentage: 100 },
        ]);
      }
      const back = write('rollback', 3, [current]);
      if (mode === 'hand')
        history[0].annotations[MESSAGE] =
          `web by hand back after green run ${u.run.id} ${FAMILY} ${PRIOR}`;
      if (mode === 'manual' || mode === 'hand') {
        u.run.conclusion = 'success';
        delete u.receipt.failed;
        u.receipt.verifiedAt = u.receipt.finishedAt;
        u.leg.status = 'live';
      } else {
        u.leg.status = 'rolled-back';
        u.leg.rollbackDeployment = back;
      }
    }
    edit(uploads, history);
  });
  f.beforeUpload.set('deployments', { deployments: history });
  f.afterUpload.set('deployments', { deployments: history });
  return f;
}

for (const modes of [
  ['manual', null],
  [null, 'manual'],
  ['manual', 'manual'],
  ['manual', 'stage'],
  ['stage', 'automatic'],
  ['automatic', null],
  ['hand', null],
  [null, 'hand'],
  ['hand', 'hand'],
  ['manual', 'hand'],
  ['hand', 'automatic'],
]) {
  test('verify the deployment sequence ' + JSON.stringify(modes), async (t) => {
    const f = restoredFixture(t, modes);
    const before = await f.provider.snapshot(f.target);
    const proof = before.acceptedLeftover;
    assert.equal(proof.accepted, true);
    assert.deepEqual(proof.chain, [BOTTOM, TOP]);
    assert.deepEqual(proof.publishRuns, ['101', '102']);
    assert.deepEqual(
      proof.restores.map((r) => r.version),
      [BOTTOM, TOP].filter((_, i) => modes[i])
    );
    const kinds = { manual: 'operator', hand: 'by-hand' };
    assert.deepEqual(
      proof.restores.map((r) => r.kind),
      modes.filter(Boolean).map((mode) => kinds[mode] ?? 'automatic')
    );
    assert.equal(proof.checks.noOtherDeployments, true);
    assert.equal(proof.checks.undeployed, undefined);
    assert.equal(f.uploadRan(), false);
  });
}

const faults = {
  'different branch': ({ bottom }) => (bottom.run.head_branch = 'other'),
  'different run': ({ bottom }) => (bottom.receipt.runIdentity = '112'),
  'nonfinal attempt': ({ bottom }) => (bottom.run.run_attempt = 2),
  'failed rollout': ({ bottom }) => (bottom.receipt.failed = true),
  'no verification': ({ bottom }) => delete bottom.receipt.verifiedAt,
  'other receipt': ({ bottom }) => (bottom.leg.candidateVersion = TOP),
  'other seal': ({ bottom }) => (bottom.leg.sealSha256 = 'd'.repeat(64)),
  'other preimage': ({ bottom }) => (bottom.leg.preimage.deployment = TOP),
  'other promotion': ({ bottom }) => (bottom.leg.promoteDeployment = TOP),
  'other stage': ({ bottom }) => (bottom.leg.stageDeployment = TOP),
  'unavailable artifact': ({ bottom }) => (bottom.missing = true),
  'wrong stamp': (_, h) => (h[0].annotations[MESSAGE] += 'x'),
  'missing phase': (_, h) => h.splice(2, 1),
  'promotion on the wrong version': (_, h) =>
    (h[1].versions[0].version_id = TOP),
  'wrong stage': (_, h) => (h[2].versions[1].percentage = 1),
  'duplicate deployment': ({ top }, h) => {
    h[0].id = h[1].id;
    top.leg.preimage.deployment = h[0].id;
  },
  'split restore': (_, h) => (h[0].versions[0].percentage = 99),
  'missing predecessor': (_, h) => h.pop(),
  'extra deployment': (_, h) => h.push(h[2]),
  'verification before upload': ({ bottom }) =>
    (bottom.receipt.verifiedAt = bottom.receipt.startedAt),
  'missing time binding': ({ bottom }) => delete bottom.receipt.startedAt,
  'different bytes': ({ bottom }) =>
    (bottom.read.modules[0].content_base64 = 'YQ=='),
  'stale next upload': ({ top }) =>
    (top.leg.preimage.deployment = deployment.id),
};
const byHand = (run, family, sha, kind = 'green run') =>
  `web by hand back after ${kind} ${run} ${family} ${sha}`;
const handFaults = {
  ...faults,
  'the new build named': ({ bottom }, h) =>
    (h[0].annotations[MESSAGE] = byHand(101, FAMILY, bottom.sha)),
  'another family named': (_, h) =>
    (h[0].annotations[MESSAGE] = byHand(101, 'other', PRIOR)),
  'another run named': (_, h) =>
    (h[0].annotations[MESSAGE] = byHand(102, FAMILY, PRIOR)),
  'the note for a cut-off run': (_, h) =>
    (h[0].annotations[MESSAGE] = byHand(101, FAMILY, PRIOR, 'run')),
  'a run that ended as failed': ({ bottom }, h) => {
    bottom.run.conclusion = 'failure';
    bottom.receipt.failed = true;
    delete bottom.receipt.verifiedAt;
    bottom.leg.status = 'rolled-back';
    bottom.leg.rollbackDeployment = h[0].id;
  },
  'a restore already on the receipt': ({ bottom }, h) =>
    (bottom.leg.rollbackDeployment = h[0].id),
  'a restore of the new version': ({ bottom }, h) =>
    (h[0].versions[0].version_id = bottom.id),
};
// Alone there is no second upload to be stale, and a newest version that
// serves at 100% was not put back at all.
const aloneFaults = {
  ...handFaults,
  'another run named': ({ bottom }, h) => {
    bottom.run.id = 102;
    h[0].annotations[MESSAGE] = byHand(102, FAMILY, PRIOR);
  },
};
delete aloneFaults['stale next upload'];
delete aloneFaults['a restore of the new version'];
const cases = (list, modes) =>
  Object.entries(list).map((fault) => [...fault, modes]);
for (const [name, edit, modes] of [
  ...cases(faults, ['manual', null]),
  ...cases(handFaults, ['hand', null]),
  ...cases(aloneFaults, ['hand']),
]) {
  test(`reject ${JSON.stringify(modes)} with ${name}`, async (t) => {
    const f = restoredFixture(t, modes, edit);
    await assert.rejects(
      f.provider.snapshot(f.target),
      name === 'split restore'
        ? /Active rollout is split/u
        : /Cannot verify secret inheritance|Named leftover acceptance refused|available publish receipt|receipt run differs/u
    );
    assert.equal(f.uploadRan(), false);
  });
}

test('one version put back by hand is proven and published over', async (t) => {
  const f = restoredFixture(t, ['hand']);
  const before = await f.provider.snapshot(f.target);
  assert.equal(before.version.id, serving.id);
  assert.equal(before.latestId, BOTTOM);
  const proof = before.acceptedLeftover;
  assert.equal(proof.accepted, true);
  assert.deepEqual(proof.chain, [BOTTOM]);
  assert.deepEqual(proof.publishRuns, ['101']);
  assert.equal(proof.restores[0].kind, 'by-hand');
  assert.equal(proof.checks.moduleBytes, true);
  assert.equal(proof.checks.noOtherDeployments, true);
  assert.equal(f.verified.length, 1);
  assert.deepEqual(await f.upload(before), f.candidate);
});

test('one version restored by the workflow keeps its own proof', async (t) => {
  const f = restoredFixture(t, ['manual']);
  const before = await f.provider.snapshot(f.target);
  assert.equal(before.version.id, serving.id);
  assert.equal(before.acceptedLeftover, undefined);
  assert.deepEqual(f.verified, []);
  assert.deepEqual(await f.upload(before), f.candidate);
});

test('an automatic restore needs the recorded deployment', async (t) => {
  const f = restoredFixture(t, ['automatic', null], ({ bottom }) => {
    bottom.leg.rollbackDeployment = TOP;
  });
  await assert.rejects(
    f.provider.snapshot(f.target),
    /Cannot verify secret inheritance/u
  );
  assert.equal(f.uploadRan(), false);
});

test('two attempts using one attestation after a restore', async (t) => {
  const f = restoredFixture(t, ['manual', null], ({ bottom, top }) => {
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
  });
  const before = await f.provider.snapshot(f.target);
  assert.equal(before.acceptedLeftover.accepted, true);
  assert.equal(f.verified.length, 1);
  assert.deepEqual(before.acceptedLeftover.publishRuns, ['101', '102']);
});

for (const conclusion of ['timed_out', 'cancelled']) {
  test('reject an incomplete run ' + conclusion, async (t) => {
    const f = restoredFixture(t, ['automatic', null], ({ bottom }) => {
      bottom.run.conclusion = conclusion;
    });
    await assert.rejects(
      f.provider.snapshot(f.target),
      /Cannot verify secret/u
    );
  });
}

test('a recorded restore is provable after a parity failure', async (t) => {
  const f = restoredFixture(t, ['automatic', null], ({ bottom }) => {
    bottom.leg.status = 'rollback-needs-reconciliation';
  });
  const { acceptedLeftover } = await f.provider.snapshot(f.target);
  assert.equal(acceptedLeftover.restores[0].kind, 'automatic');
  assert.equal(acceptedLeftover.restores[0].publishRun, '101');
});

test('an unrecorded automatic write cannot be assumed', async (t) => {
  const f = restoredFixture(t, ['automatic', null], ({ bottom }) => {
    bottom.leg.status = 'rollback-needs-reconciliation';
    delete bottom.leg.rollbackDeployment;
  });
  await assert.rejects(f.provider.snapshot(f.target), /Cannot verify secret/u);
});

test('a foreign write between legs stops the walk', async (t) => {
  const f = restoredFixture(t, ['manual', 'manual'], (_, h) => {
    h.splice(3, 0, { ...structuredClone(deployment), id: TOP });
  });
  await assert.rejects(f.provider.snapshot(f.target), /Cannot verify secret/u);
});

test('the receipt search spans six restores and other releases', async (t) => {
  const f = receiptFixture(t, ({ config }) => {
    config.intervening = Array.from({ length: 12 }, (_, index) => ({
      ...failedRun(300 + index),
      display_title:
        index < 6
          ? 'Restore Vinext from prior rollout'
          : 'Publish sealed Vinext',
      conclusion: 'success',
    }));
  });
  const before = await f.provider.snapshot(f.target);
  assert.ok(f.calls.some((p) => p.endsWith('&per_page=40')));
  assert.deepEqual(before.acceptedLeftover.publishRuns, ['101', '102']);
});

for (const count of [3, 4]) {
  test(
    'complete and truncated histories for ' + count + ' operator restores',
    async (t) => {
      const f = restoredFixture(t, Array(count).fill('manual'));
      const { deployments } = f.beforeUpload.get('deployments');
      assert.equal(deployments.length, 3 * count + 1);
      const proof = (await f.provider.snapshot(f.target)).acceptedLeftover;
      assert.equal(proof.restores.length, count);
      assert.ok(proof.restores.every((r) => r.kind === 'operator'));
      assert.equal(proof.restores[0].publishRun, '101');
      assert.equal(f.verified.length, 2);
      deployments.pop();
      await assert.rejects(
        f.provider.snapshot(f.target),
        /Cannot verify secret/u
      );
    }
  );
}
