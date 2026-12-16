// The one-time pinned replacement of a serving Worker whose live build-info
// cannot be read (serving-workers-baseline.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANDIDATE,
  ENABLED,
  harness,
  LIVE,
  OTHER,
  REHEARSAL,
  SERVING,
  SHA,
} from './serving-workers.fixture.mjs';
import {
  publish,
  SERVING_WORKERS,
  servingPublicationHold,
  unreadableBaseline,
} from './serving-workers.mjs';

const NEXT = 'c'.repeat(40);
const pin = (versionId = SERVING, commit = LIVE) => ({
  ...SERVING_WORKERS.learn,
  unreadableLiveBaseline: {
    versionId,
    commit,
    reason: 'build-info needs a session',
  },
});

/**
 * The harness with an edge whose public build-info answers 401 while `when`
 * holds; the candidate behind the version override still answers. Publishes
 * take the guarded path, and every version upload is counted.
 */
function unreadableHarness(when, harnessOptions) {
  const setup = harness(harnessOptions);
  const fetchImpl = setup.options.fetchImpl;
  const exec = setup.options.exec;
  setup.uploads = 0;
  setup.options.fetchImpl = async (url, init = {}) => {
    const override = init.headers?.['Cloudflare-Workers-Version-Overrides'];
    if (url.endsWith('/api/build-info') && !override && when(setup.state))
      return new Response('{"error":"Unauthorized"}', { status: 401 });
    return fetchImpl(url, init);
  };
  setup.options.exec = (command, args, execOptions) => {
    if (args[1] === 'publish') setup.uploads += 1;
    return exec(command, args, execOptions);
  };
  setup.options.guardPublisherWrites = true;
  setup.options.checkAdmission = async () => {};
  return setup;
}

const servingPinned = (state) =>
  state.deployment.versions.some(({ version_id }) => version_id === SERVING);

const accepted = (receipt) =>
  receipt.steps.find(
    (step) => step.step === 'unreadable-live-baseline-accepted'
  );

/** Assert a refused publish wrote nothing and uploaded no version. */
async function refused(setup, publishOptions, error, sha = SHA) {
  await assert.rejects(
    publish('learn', sha, setup.out, { ...setup.options, ...publishOptions }),
    error
  );
  assert.deepEqual(setup.state.writes, []);
  assert.equal(setup.uploads, 0);
}

test('an unreadable live build without a pin is refused before any write', async () => {
  await refused(
    unreadableHarness(() => true),
    { config: SERVING_WORKERS.learn },
    /live build identity unreadable/
  );
});

test('the pinned serving version is replaced once and recorded', async () => {
  const setup = unreadableHarness(servingPinned);
  const ancestry = [];
  const receipt = await publish('learn', SHA, setup.out, {
    ...setup.options,
    config: pin(),
    isAncestor: (ancestor, descendant) => {
      ancestry.push([ancestor, descendant]);
      return true;
    },
  });
  assert.equal(receipt.outcome, 'published');
  assert.equal(receipt.rollbackVersion, SERVING);
  assert.equal(accepted(receipt)?.servingVersion, SERVING);
  assert.equal(accepted(receipt)?.commit, LIVE);
  assert.deepEqual(ancestry, [[LIVE, SHA]]);
  const source = receipt.steps.find((step) => step.step === 'source');
  assert.equal(source.action, 'publish');
  assert.equal(setup.uploads, 1);
  assert.deepEqual(setup.state.deployment.versions, [
    { version_id: CANDIDATE, percentage: 100 },
  ]);
});

test('a candidate that does not descend from the pinned commit is refused', async () => {
  await refused(
    unreadableHarness(() => true),
    { config: pin(), isAncestor: (ancestor) => ancestor !== LIVE },
    new RegExp(`live ${LIVE} is not an ancestor of ${SHA}`)
  );
});

test('the pinned commit itself is current, not republished', async () => {
  const setup = unreadableHarness(() => true);
  const receipt = await publish('learn', LIVE, setup.out, {
    ...setup.options,
    config: pin(),
  });
  assert.equal(receipt.outcome, 'current');
  assert.deepEqual(setup.state.writes, []);
  assert.equal(setup.uploads, 0);
});

test('a serving version other than the pin is refused', async () => {
  await refused(
    unreadableHarness(() => true),
    { config: pin(OTHER) },
    /live build identity unreadable/
  );
});

test('a split deployment is refused even when the pin is listed', async () => {
  const setup = unreadableHarness(() => true);
  setup.state.deployment.versions = [
    { version_id: SERVING, percentage: 50 },
    { version_id: OTHER, percentage: 50 },
  ];
  await refused(setup, { config: pin() }, /serving deployment is split/);
});

test('the pin admits nothing after the first replacement', async () => {
  let always = false;
  const setup = unreadableHarness(
    (current) => always || servingPinned(current)
  );
  const first = await publish('learn', SHA, setup.out, {
    ...setup.options,
    config: pin(),
  });
  assert.equal(first.outcome, 'published');
  const writes = setup.state.writes.length;
  const uploads = setup.uploads;
  always = true;
  await assert.rejects(
    publish('learn', NEXT, setup.out, { ...setup.options, config: pin() }),
    /live build identity unreadable/
  );
  assert.equal(setup.state.writes.length, writes);
  assert.equal(setup.uploads, uploads);
});

test('a readable live build takes precedence over the pin', async () => {
  const setup = unreadableHarness(() => false);
  await refused(
    setup,
    // The pin matches the serving version and its commit passes ancestry, so
    // only the readable live build can refuse this publish.
    {
      config: pin(SERVING, NEXT),
      isAncestor: (ancestor) => ancestor !== LIVE,
    },
    new RegExp(`live ${LIVE} is not an ancestor of ${SHA}`)
  );
  const receipt = await publish('learn', SHA, setup.out, {
    ...setup.options,
    config: pin(),
  });
  assert.equal(receipt.outcome, 'published');
  assert.equal(accepted(receipt), undefined);
});

test('the unguarded path, rehearsals and supersede dispatches never use the pin', async () => {
  const unguarded = unreadableHarness(() => true);
  unguarded.options.guardPublisherWrites = false;
  await refused(unguarded, { config: pin() }, /live build identity unreadable/);
  await refused(
    unreadableHarness(() => true),
    { env: REHEARSAL, mode: 'rehearse', config: pin() },
    /live build identity unreadable/
  );
  await refused(
    unreadableHarness(() => true),
    { env: ENABLED, supersede: LIVE, config: pin() },
    /live build identity unreadable/
  );
});

test('a malformed pin stops the publish even when live build-info is readable', async () => {
  for (const when of [() => true, () => false])
    for (const unreadableLiveBaseline of [
      { versionId: 'not-a-version', commit: LIVE, reason: 'x' },
      { versionId: SERVING, commit: LIVE, reason: '  ' },
      { versionId: SERVING, reason: 'no commit' },
      { versionId: SERVING, commit: 'abc1234', reason: 'short commit' },
    ])
      await refused(
        unreadableHarness(when),
        { config: { ...SERVING_WORKERS.learn, unreadableLiveBaseline } },
        /unreadableLiveBaseline needs a version id, a 40-hex commit and a reason/
      );
});

test('every declared pin is well formed', () => {
  for (const [app, config] of Object.entries(SERVING_WORKERS)) {
    const baseline = config.unreadableLiveBaseline;
    if (!baseline) continue;
    assert.equal(
      unreadableBaseline(config, null, baseline.versionId, {
        mode: 'publish',
        supersede: '',
        guarded: true,
      }),
      baseline,
      app
    );
  }
});

test('a switched-off build workflow holds the app it builds', () => {
  const switchedOff = new Set(['infrastructure-cloudflare.yaml']);
  const policy = {
    productionPublicationHold: () => undefined,
    switchboardHold: (workflow) =>
      switchedOff.has(workflow) ? `held: ${workflow}` : undefined,
  };
  // An app built by a differently named workflow, as admin is.
  const config = {
    ...SERVING_WORKERS.learn,
    buildWorkflow: 'infrastructure-cloudflare.yaml',
  };
  const main = { ref: 'refs/heads/main', config };
  assert.equal(
    servingPublicationHold('admin', policy, main),
    'held: infrastructure-cloudflare.yaml'
  );
  assert.equal(
    servingPublicationHold('learn', policy, { ref: 'refs/heads/main' }),
    undefined
  );
  switchedOff.clear();
  assert.equal(servingPublicationHold('admin', policy, main), undefined);
  assert.equal(
    servingPublicationHold(
      'admin',
      {
        ...policy,
        productionPublicationHold: (workflow) => `held: ${workflow}`,
      },
      main
    ),
    'held: admin-cloudflare.yaml'
  );
});

test('an app built only on main is held on every other ref', () => {
  const policy = {
    productionPublicationHold: () => undefined,
    switchboardHold: () => undefined,
  };
  for (const app of ['admin', 'git']) {
    assert.equal(SERVING_WORKERS[app].mainOnlyBuild, true, app);
    assert.equal(
      servingPublicationHold(app, policy, { ref: 'refs/heads/main' }),
      undefined
    );
    for (const ref of ['refs/heads/production', undefined])
      assert.equal(
        servingPublicationHold(app, policy, { ref }),
        `held: ${app} seals its production artifact only on main`
      );
  }
  assert.equal(
    servingPublicationHold('learn', policy, { ref: 'refs/heads/production' }),
    undefined
  );
});
