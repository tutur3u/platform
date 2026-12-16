// A hand-uploaded serving build from a commit that never reached main
// (handUploadedBaseline.offBranch, serving-workers-baseline.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { handUploadedSupersede } from './serving-workers-baseline.mjs';
import {
  CANDIDATE,
  harness,
  LIVE,
  OTHER,
  REHEARSAL,
  SERVING,
  SHA,
} from './serving-workers.fixture.mjs';
import { publish, SERVING_WORKERS } from './serving-workers.mjs';

const reason = 'hand upload from a commit that never reached main';
const offBranch = (overrides = {}) => ({
  commit: LIVE,
  versionId: SERVING,
  offBranch: true,
  reason,
  ...overrides,
});

/** Publish learn with `baseline` while the live commit is off main. */
function run(baseline, { supersede, mode } = {}) {
  const { out, options } = harness();
  return publish('learn', SHA, out, {
    ...options,
    ...(mode ? { mode, env: REHEARSAL } : {}),
    // LIVE is on no branch: nothing descends from it and it contains nothing.
    isAncestor: () => false,
    requireMatchingOrigin: true,
    ...(supersede ? { supersede } : {}),
    config: {
      ...SERVING_WORKERS.learn,
      probes: [''],
      handUploadedBaseline: baseline,
    },
  });
}

test('an off-branch pin supersedes exactly its commit at its version', async () => {
  const receipt = await run(offBranch());
  assert.equal(receipt.outcome, 'published');
  const source = receipt.steps.find((step) => step.step === 'source');
  assert.equal(source?.superseded, LIVE);
});

test('a rehearsal never supersedes through an off-branch pin', async () => {
  await assert.rejects(
    run(offBranch(), { mode: 'rehearse' }),
    new RegExp(`live ${LIVE} is not an ancestor of ${SHA}`)
  );
});

test('without offBranch the ancestry rule still refuses', async () => {
  await assert.rejects(
    run(offBranch({ offBranch: undefined })),
    new RegExp(`live ${LIVE} is not an ancestor of ${SHA}`)
  );
  await assert.rejects(
    run(offBranch({ offBranch: 'true' })),
    /is not an ancestor/
  );
});

test('an off-branch pin for another commit or version proves nothing', async () => {
  for (const baseline of [
    offBranch({ commit: 'd'.repeat(40) }),
    offBranch({ versionId: OTHER }),
    offBranch({ versionId: CANDIDATE }),
  ])
    await assert.rejects(
      run(baseline),
      /does not prove the active Worker version/
    );
});

test('an off-branch pin needs both its commit and its version', () => {
  assert.equal(
    handUploadedSupersede(offBranch(), LIVE, SERVING, 'publish'),
    LIVE
  );
  assert.equal(
    handUploadedSupersede(offBranch(), LIVE, SERVING, 'rehearse'),
    ''
  );
  for (const baseline of [
    offBranch({ versionId: undefined }),
    offBranch({ commit: undefined }),
    offBranch({ commit: 'not-a-sha' }),
    offBranch({ reason: ' ' }),
    undefined,
  ])
    assert.equal(
      handUploadedSupersede(baseline, LIVE, SERVING, 'publish'),
      '',
      JSON.stringify(baseline)
    );
  assert.equal(handUploadedSupersede(offBranch(), LIVE, OTHER, 'publish'), '');
  assert.equal(
    handUploadedSupersede(offBranch(), 'e'.repeat(40), SERVING, 'publish'),
    ''
  );
});

test('only Inventory declares an off-branch pin', async () => {
  const { SATELLITE_WORKERS, satelliteConfig } =
    await import('./satellite-workers-production.mjs');
  const declared = [
    ...Object.entries(SERVING_WORKERS),
    ...Object.keys(SATELLITE_WORKERS).map((app) => [app, satelliteConfig(app)]),
  ]
    .filter(
      ([, config]) => config.handUploadedBaseline?.offBranch !== undefined
    )
    .map(([app]) => app);
  assert.deepEqual(declared, ['inventory']);
});
