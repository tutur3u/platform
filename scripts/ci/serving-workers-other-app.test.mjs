// A Worker whose build-info answers for another app (otherBuildApp,
// serving-workers-identity.mjs): that app's commit never counts as its own.
import assert from 'node:assert/strict';
import test from 'node:test';
import { satelliteConfig } from './satellite-workers-production.mjs';
import { handUploadedBaselineAccepted } from './serving-workers-baseline.mjs';
import {
  CANDIDATE,
  harness,
  LIVE,
  SERVING,
  servingOnly,
  SHA,
} from './serving-workers.fixture.mjs';
import {
  buildIdentityProblem,
  otherBuildApp,
  ownBuildCommit,
} from './serving-workers-identity.mjs';
import { plan, publish, SERVING_WORKERS } from './serving-workers.mjs';

const pin = {
  versionId: SERVING,
  reason: 'hand upload whose build-info answers from web',
};
const web = (commitHash) => Response.json({ appName: 'web', commitHash });
const step = (receipt, name) => receipt.steps.find((s) => s.step === name);

/**
 * Publish learn while its serving version passes build-info on to web, which
 * serves `webCommit`. `after(version)` can replace later plain answers.
 */
function run(webCommit, { baseline, after, ...extra } = {}) {
  const { state, out, options } = harness();
  let uploads = 0;
  const fetchImpl = async (url, init = {}) => {
    const plain = !init.headers?.['Cloudflare-Workers-Version-Overrides'];
    if (plain && url.endsWith('/api/build-info')) {
      const [{ version_id: version }] = state.deployment.versions;
      if (version === SERVING) return web(webCommit);
      const answer = after?.(version);
      if (answer) return answer;
    }
    return options.fetchImpl(url, init);
  };
  const receipt = publish('learn', SHA, out, {
    ...options,
    fetchImpl,
    exec: (command, args) => {
      if (args[1] === 'publish') uploads += 1;
      return options.exec(command, args);
    },
    guardPublisherWrites: true,
    checkAdmission: async () => {},
    requireMatchingOrigin: true,
    config: {
      ...SERVING_WORKERS.learn,
      probes: [''],
      handUploadedBaseline: baseline,
    },
    ...extra,
  });
  return { state, receipt, uploads: () => uploads };
}

test('a pinned upload is replaced although the other app serves the source', async () => {
  const { state, receipt: pending, uploads } = run(SHA, { baseline: pin });
  const receipt = await pending;
  assert.equal(receipt.outcome, 'published');
  assert.equal(receipt.version, CANDIDATE);
  assert.equal(uploads(), 1);
  assert.equal(step(receipt, 'source').action, 'publish');
  assert.match(step(receipt, 'source').reason, /answers for web/);
  assert.deepEqual(state.deployment.versions, [
    { version_id: CANDIDATE, percentage: 100 },
  ]);
});

test("the other app's commit is not compared with the source", async () => {
  const { receipt } = run(LIVE, {
    baseline: pin,
    isAncestor: () => assert.fail('no ancestry of another app'),
  });
  assert.equal((await receipt).outcome, 'published');
});

test('without an accepted pin another app is refused before any write', async () => {
  for (const [options, error] of [
    [{}, /does not prove the active Worker version/],
    [
      { baseline: { ...pin, versionId: CANDIDATE } },
      /does not prove the active Worker version/,
    ],
    // A pin with a commit needs the app itself to report that commit.
    [
      { baseline: { ...pin, commit: SHA } },
      /does not prove the active Worker version/,
    ],
    [{ requireMatchingOrigin: false }, /answers for web, not for this app/],
    [
      { requireMatchingOrigin: false, supersede: SHA },
      /answers for web, not for this app/,
    ],
  ]) {
    const { state, receipt, uploads } = run(SHA, options);
    await assert.rejects(receipt, error);
    assert.equal(uploads(), 0);
    assert.deepEqual(state.writes, []);
  }
});

test('the assigned build is not verified through another app', async () => {
  const { state, receipt } = run(SHA, {
    baseline: pin,
    after: () => web(SHA),
  });
  await assert.rejects(receipt, /Public origin does not serve the assigned/);
  // The hand upload's own source is unknown, so nothing restores it.
  assert.deepEqual(state.deployment.versions, [
    { version_id: CANDIDATE, percentage: 100 },
  ]);
});

test('a candidate that answers for another app fails the smoke', async () => {
  const { state, out, options } = harness({
    candidateInfo: { appName: 'web' },
  });
  await assert.rejects(
    publish('learn', SHA, out, options),
    /smoke failed: build-info answers for web, not tuturuuu-learn/
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('plan selects an app whose build-info answers for another app', async () => {
  const stale = await plan(SHA, {
    only: 'learn',
    fetchImpl: async () => web(SHA),
    sleep: async () => {},
  });
  assert.deepEqual(stale, ['learn']);
});

test('build-info counts only for the app the Worker is named after', () => {
  const body = (info) => JSON.stringify(info);
  const own = body({ appName: 'learn', commitHash: SHA });
  assert.equal(otherBuildApp(own, 'tuturuuu-learn'), '');
  assert.equal(ownBuildCommit(own, 'tuturuuu-learn'), SHA);
  assert.equal(
    buildIdentityProblem(own, { worker: 'tuturuuu-learn' }),
    undefined
  );
  for (const [appName, named] of [
    ['web', 'web'],
    ['Learn', 'an unnamed app'],
    ['x\ny', 'an unnamed app'],
    [['learn'], 'an unnamed app'],
    [undefined, 'an unnamed app'],
  ]) {
    const other = body({ appName, commitHash: SHA });
    assert.equal(otherBuildApp(other, 'tuturuuu-learn'), named);
    assert.equal(ownBuildCommit(other, 'tuturuuu-learn'), null);
  }
  // No commit is an unreadable build, not another app's.
  for (const none of ['<html>', 'null', body({ appName: 'web' })]) {
    assert.equal(otherBuildApp(none, 'tuturuuu-learn'), '');
    assert.equal(ownBuildCommit(none, 'tuturuuu-learn'), null);
  }
});

test('every pin with a commit refuses an answer from another app', () => {
  for (const app of ['pay', 'external', 'shortener']) {
    const { handUploadedBaseline: baseline } = satelliteConfig(app);
    const accepts = (other) =>
      handUploadedBaselineAccepted(
        baseline,
        baseline.commit,
        baseline.versionId,
        other
      );
    assert.equal(accepts(''), true, app);
    assert.equal(accepts('web'), false, app);
  }
});
