import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { serving } from './web-vinext-hosted-accept.fixture.mjs';
import { BOTTOM, TOP } from './web-vinext-hosted-accept-chain.fixture.mjs';
import { MESSAGE } from './web-vinext-hosted-candidate.mjs';
import {
  INTERRUPTED_PUBLISHES,
  interruptedPublish,
} from './web-vinext-hosted-interrupted.mjs';
import {
  deployment,
  FAMILY,
  NEXT,
  PRIOR,
  settingsFor,
} from './web-vinext-hosted-provider.fixture.mjs';
import { PHASE_FAILED } from './web-vinext-hosted-phase.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { receiptFixture } from './web-vinext-hosted-receipt-chain.fixture.mjs';

const SOURCE = /^Cannot verify secret inheritance/u;
const CHAIN = /^Named leftover acceptance refused/u;
const SEAL = /^Leftover seal refused/u;
const SPLIT = /^Active rollout is split/u;
const refusedAs = (message) => ({ message });
const LATER = '2099-01-01T00:00:00Z';
const id = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const full = (version) => [{ version_id: version, percentage: 100 }];

/** Run 101 was cut off in `state`; its receipt can't be read. */
function cutOff(t, state, edit = () => {}, { above = false } = {}) {
  const history = [structuredClone(deployment)];
  const f = receiptFixture(t, (uploads) => {
    const { bottom, top, config } = uploads;
    config.single = !above;
    const created = Date.parse(bottom.version.metadata.created_on);
    Object.assign(bottom.run, {
      conclusion: 'cancelled',
      created_at: new Date(created - 60_000).toISOString(),
      updated_at: new Date(created + 900_000).toISOString(),
    });
    bottom.missing = true;
    const write = (n, message, versions) =>
      history.unshift({
        id: id(n),
        versions,
        annotations: { [MESSAGE]: message },
      });
    const mark = (phase) =>
      `hosted vinext ${phase} 101 ${FAMILY} ${bottom.sha}`;
    const deployments = { before: deployment.id };
    if (state !== 'uploaded') {
      write('e1', mark('stage'), [
        ...full(serving.id),
        { version_id: BOTTOM, percentage: 0 },
      ]);
      deployments.stage = id('e1');
    }
    if (state === 'restored') {
      write('e2', mark('promote'), full(BOTTOM));
      write(
        'e3',
        `web by hand back after run 101 ${FAMILY} ${PRIOR}`,
        full(serving.id)
      );
      Object.assign(deployments, { promote: id('e2'), restore: id('e3') });
    }
    top.leg.preimage.deployment = history[0].id;
    const entry = {
      family: FAMILY,
      state,
      until: LATER,
      run: '101',
      sealRun: bottom.runId,
      sha: bottom.sha,
      digest: bottom.digest,
      serving: serving.id,
      candidate: BOTTOM,
      deployments,
    };
    const entries = [entry];
    config.providerOptions = {
      interruptedOf: (family) => interruptedPublish(family, entries),
    };
    edit({ ...uploads, entry, entries, history });
  });
  f.beforeUpload.set('deployments', { deployments: history });
  f.afterUpload.set('deployments', { deployments: history });
  if (!above) {
    f.beforeUpload.set(`versions/${TOP}`, f.top.version);
    f.beforeUpload.set(
      'versions?per_page=3',
      f.versions(BOTTOM, TOP, serving.id)
    );
  }
  return f;
}
const snapshot = (f) => f.provider.snapshot(f.target);

test('every listed cut-off run is complete, and other families have none', () => {
  for (const { family } of INTERRUPTED_PUBLISHES)
    assert.doesNotThrow(() => interruptedPublish(family));
  assert.equal(interruptedPublish(FAMILY, []), undefined);
});

for (const state of ['uploaded', 'staged', 'restored']) {
  test(`a listed run cut off as ${state} is proven and published over`, async (t) => {
    const f = cutOff(t, state);
    const before = await snapshot(f);
    assert.equal(before.version.id, serving.id);
    assert.equal(before.sha, PRIOR);
    const proof = before.acceptedLeftover;
    assert.equal(proof.accepted, true);
    assert.deepEqual(proof.chain, [BOTTOM]);
    assert.deepEqual(proof.publishRuns, ['101']);
    assert.deepEqual(proof.restores, [
      {
        kind: `interrupted-${state}`,
        publishRun: '101',
        version: BOTTOM,
        deployment: before.deployment.id,
      },
    ]);
    assert.equal(proof.checks.moduleBytes, true);
    assert.equal(proof.checks.noOtherDeployments, true);
    assert.equal(f.verified.length, 1);
    assert.deepEqual(await f.upload(before), f.candidate);
  });

  test(`without its entry a run cut off as ${state} stays refused`, async (t) => {
    const f = cutOff(t, state, ({ entries }) => entries.pop());
    await assert.rejects(
      snapshot(f),
      refusedAs(state === 'staged' ? SPLIT : SOURCE)
    );
    assert.equal(f.uploadRan(), false);
  });
}

test('a later failed upload above a listed run is still proven', async (t) => {
  const f = cutOff(t, 'restored', undefined, { above: true });
  const { acceptedLeftover } = await snapshot(f);
  assert.deepEqual(acceptedLeftover.chain, [BOTTOM, TOP]);
  assert.deepEqual(acceptedLeftover.publishRuns, ['101', '102']);
});

const faults = {
  'an expired entry': ({ entry }) => (entry.until = '2026-12-01T00:00:00Z'),
  'another family': ({ entry }) => (entry.family = 'web-rest'),
  'another run': ({ entry }) => (entry.run = '104'),
  'another seal': ({ entry }) => (entry.sealRun = '101'),
  'another digest': ({ entry }) => (entry.digest = 'd'.repeat(64)),
  'another commit': ({ entry }) => (entry.sha = PRIOR),
  'another serving version': ({ entry }) => (entry.serving = TOP),
  'another candidate': ({ entry }) => (entry.candidate = TOP),
  'another preimage': ({ entry }) => (entry.deployments.before = TOP),
  'another stage': ({ entry }) => (entry.deployments.stage = TOP),
  'another promotion': ({ entry }) => (entry.deployments.promote = TOP),
  'another restore': ({ entry }) => (entry.deployments.restore = TOP),
  'an extra phase': ({ entry }) => (entry.state = 'staged'),
  'an unknown state': ({ entry }) => (entry.state = 'promoted'),
  'no expiry': ({ entry }) => delete entry.until,
  'a repeated id': ({ entry }) =>
    (entry.deployments.stage = entry.deployments.restore),
  'two open entries': ({ entry, entries }) =>
    entries.push(structuredClone(entry)),
  'a successful run': ({ bottom }) => (bottom.run.conclusion = 'success'),
  'a run that is still going': ({ bottom }) =>
    (bottom.run.status = 'in_progress'),
  'a second attempt': ({ bottom }) => (bottom.run.run_attempt = 2),
  'a run on another branch': ({ bottom }) => (bottom.run.head_branch = 'other'),
  'an upload before the run': ({ bottom }) =>
    (bottom.run.created_at = bottom.run.updated_at),
  'an upload after the run': ({ bottom }) =>
    (bottom.run.updated_at = bottom.run.created_at),
  'another restore message': ({ history }) =>
    (history[0].annotations[MESSAGE] += 'x'),
  'a restore of another build': ({ history, bottom }) =>
    (history[0].annotations[MESSAGE] =
      `web by hand back after run 101 ${FAMILY} ${bottom.sha}`),
  'no promotion on record': ({ history }) => history.splice(1, 1),
  'a promotion of another version': ({ history }) =>
    (history[1].versions = full(TOP)),
  'a stage with traffic': ({ history }) => {
    history[2].versions[0].percentage = 99;
    history[2].versions[1].percentage = 1;
  },
  'a deployment in between': ({ history }) =>
    history.splice(1, 0, { ...structuredClone(deployment), id: TOP }),
  'a write after the restore': ({ history }) =>
    history.unshift({ ...structuredClone(deployment), id: TOP }),
  'an earlier deployment of the same version': ({ history }) =>
    history.push({ id: TOP, versions: full(BOTTOM) }),
  'no preimage on record': ({ history }) => history.pop(),
  'other bytes': ({ bottom }) =>
    (bottom.read.modules[0].content_base64 = 'YQ=='),
  'another uploader': ({ bottom }) =>
    (bottom.version.metadata.author_id = 'someone-else'),
  'a version in between': ({ bottom }) => (bottom.version.number += 1),
};
// These reach the seal or the chain check; every other fault stops before it.
const later = {
  'another seal': SEAL,
  'an earlier deployment of the same version': CHAIN,
  'other bytes': CHAIN,
  'another uploader': CHAIN,
};
for (const [name, edit] of Object.entries(faults))
  test(`a run cut off after its promotion is refused with ${name}`, async (t) => {
    const f = cutOff(t, 'restored', edit);
    await assert.rejects(snapshot(f), refusedAs(later[name] ?? SOURCE));
    assert.equal(f.uploadRan(), false);
  });

test('an active stage is accepted only as listed', async (t) => {
  for (const [edit, message] of [
    [({ history }) => (history[0].id = TOP), SPLIT],
    [
      ({ history }) => {
        history[0].versions[0].percentage = 90;
        history[0].versions[1].percentage = 10;
      },
      SOURCE,
    ],
    [({ history }) => (history[0].versions[1].version_id = TOP), SOURCE],
    [({ history }) => (history[0].annotations[MESSAGE] += 'x'), SOURCE],
  ])
    await assert.rejects(
      snapshot(cutOff(t, 'staged', edit)),
      refusedAs(message)
    );
});

// Each case is accepted once the stage is gone, so only the unproven stage can
// cause its refusal.
test('a listed stage is refused when serving is the newest upload', async (t) => {
  const read = (edit) => {
    const f = cutOff(t, 'staged', edit);
    f.beforeUpload.set('versions?per_page=1', f.versions(serving.id));
    f.beforeUpload.set('settings', settingsFor(serving));
    return snapshot(f);
  };
  const plain = await read(({ history }) => history.shift());
  assert.equal(plain.version.id, serving.id);
  assert.equal(plain.acceptedLeftover, undefined);
  await assert.rejects(read(), refusedAs(SOURCE));
});

test('a listed stage is refused when the chain never reaches its version', async (t) => {
  const read = (staged) =>
    snapshot(
      cutOff(t, 'staged', ({ entry, history, bottom }) => {
        entry.candidate = TOP;
        history[0].versions[1].version_id = TOP;
        if (!staged) history.shift();
        // The newest upload is another run's, proven by its own receipt.
        bottom.missing = false;
        bottom.run.conclusion = 'failure';
        bottom.leg.preimage.deployment = history[0].id;
      })
    );
  const { acceptedLeftover } = await read(false);
  assert.deepEqual(acceptedLeftover.chain, [BOTTOM]);
  assert.equal(acceptedLeftover.restores, undefined);
  await assert.rejects(read(true), refusedAs(SOURCE));
});

test('an entry states that no SSO secrets were sent, where a family holds them', () => {
  const listed = (family, ssoSecretsSent) =>
    interruptedPublish(family, [
      {
        family,
        state: 'uploaded',
        until: LATER,
        run: '101',
        sealRun: '100',
        sha: PRIOR,
        digest: 'd'.repeat(64),
        serving: serving.id,
        candidate: BOTTOM,
        deployments: { before: deployment.id },
        ssoSecretsSent,
      },
    ]);
  for (const family of ['api-core', 'public-auth']) {
    assert.equal(listed(family, false).family, family);
    for (const sent of [undefined, null, true, 'false'])
      assert.throws(() => listed(family, sent), refusedAs(SOURCE));
  }
  assert.equal(listed('web-rest').family, 'web-rest');
  assert.throws(() => listed('web-rest', false), refusedAs(SOURCE));
});

/** Publishes over an active stage and records every write and guard call. */
async function publishOver(t, smoke) {
  const f = cutOff(t, 'staged');
  const writes = [];
  const guarded = [];
  const receiptPath = join(f.directory, 'over.json');
  const publish = publishFamilies(
    { sha: NEXT, runId: '104', targets: [f.target] },
    {
      runIdentity: '103',
      directory: f.directory,
      receiptPath,
      checkPin() {},
      rollbackGuard: async (request) => guarded.push(request),
      provider: {
        ...f.provider,
        smoke,
        upload: (_, before) => f.upload(before),
        assign: async (_, expected, shares, mark, options) => {
          assert.equal((await f.provider.active(FAMILY)).id, expected.id);
          options.onSending?.();
          writes.push([mark.split(' ')[2], shares]);
          const result = {
            id: id(`f${writes.length}`),
            versions: Object.entries(shares).map(
              ([version_id, percentage]) => ({ version_id, percentage })
            ),
          };
          f.afterUpload.set('deployments', { deployments: [result] });
          options.onAccepted?.(result.id);
          return result;
        },
      },
    }
  );
  const failure = await publish.then(
    () => undefined,
    (error) => error
  );
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  return { f, writes, guarded, failure, leg: receipt.families[FAMILY] };
}

test('a publish over an active stage stages and promotes only the new version', async (t) => {
  const { f, writes, guarded, failure, leg } = await publishOver(
    t,
    async () => {}
  );
  assert.equal(failure, undefined);
  assert.equal(leg.status, 'live');
  assert.equal(leg.preimage.version, serving.id);
  assert.equal(leg.leftoverAcceptance.restores[0].kind, 'interrupted-staged');
  assert.deepEqual(writes, [
    ['stage', { [serving.id]: 100, [f.candidate.id]: 0 }],
    ['promote', { [f.candidate.id]: 100 }],
  ]);
  assert.deepEqual(guarded, []);
});

test('a failure after that promotion puts the serving version back alone', async (t) => {
  const { f, writes, guarded, failure, leg } = await publishOver(
    t,
    async (_target, _sha, candidate) => {
      if (!candidate)
        throw new Error('Canonical smoke saw an unexpected build identity');
    }
  );
  assert.equal(failure?.message, PHASE_FAILED);
  assert.equal(leg.failurePhase, 'promote-intent');
  assert.equal(leg.failureCheck, 'smoke-identity');
  assert.equal(leg.status, 'rolled-back');
  assert.deepEqual(writes, [
    ['stage', { [serving.id]: 100, [f.candidate.id]: 0 }],
    ['promote', { [f.candidate.id]: 100 }],
    ['rollback', { [serving.id]: 100 }],
  ]);
  assert.deepEqual(guarded, [
    { family: FAMILY, sourceSha: PRIOR, versionId: serving.id },
  ]);
});
