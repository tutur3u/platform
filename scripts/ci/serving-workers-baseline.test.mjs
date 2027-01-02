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
  stamped,
  stampOf,
} from './serving-workers.fixture.mjs';
import {
  handUploadedBaselineAccepted,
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

test('the observed commit must match the serving build or its exact version pin', async () => {
  for (const readable of [true, false]) {
    await refused(
      unreadableHarness(() => !readable),
      {
        config: pin(),
        env: { ...ENABLED, SERVING_OBSERVED_SHA: NEXT },
      },
      /Serving source differs/
    );
  }
});

test('observed build evidence must identify the serving version before upload', async () => {
  for (const [status, stamp, error] of [
    [200, stampOf('learn', OTHER), /Serving build stamp differs/],
    [503, stampOf('learn', SERVING), /did not return HTTP 200/],
    [200, null, /origin does not prove the active Worker/],
  ]) {
    const setup = unreadableHarness(() => false);
    const fetchImpl = setup.options.fetchImpl;
    await refused(
      setup,
      {
        env: { ...ENABLED, SERVING_OBSERVED_SHA: LIVE },
        fetchImpl: async (url, init) => {
          if (url.endsWith('/api/build-info'))
            return stamped(
              JSON.stringify({ appName: 'learn', commitHash: LIVE }),
              stamp,
              { status }
            );
          if (url.endsWith('/versions/' + SERVING))
            return Response.json({
              success: true,
              result: {
                annotations: { 'workers/message': stamp ? LIVE : SHA },
              },
            });
          return fetchImpl(url, init);
        },
      },
      error
    );
  }
});

test('an unstamped observation needs the exact app and commit from the publisher', async () => {
  for (const message of [
    `learn ${SHA} replacing ${LIVE}`,
    `admin ${LIVE}`,
    `learn ${LIVE}`,
  ]) {
    const setup = unreadableHarness(() => false);
    const fetchImpl = setup.options.fetchImpl;
    const options = {
      env: { ...ENABLED, SERVING_OBSERVED_SHA: LIVE },
      fetchImpl: async (url, init) => {
        if (url.endsWith('/versions/' + SERVING))
          return Response.json({
            success: true,
            result: { annotations: { 'workers/message': message } },
          });
        if (
          url.endsWith('/api/build-info') &&
          !init?.headers?.['Cloudflare-Workers-Version-Overrides'] &&
          servingPinned(setup.state)
        )
          return Response.json({ appName: 'learn', commitHash: LIVE });
        return fetchImpl(url, init);
      },
    };
    if (message !== `learn ${LIVE}`) {
      await refused(setup, options, /origin does not prove the active Worker/);
      continue;
    }
    const receipt = await publish('learn', SHA, setup.out, {
      ...setup.options,
      ...options,
    });
    assert.equal(receipt.outcome, 'published');
    assert.equal(setup.uploads, 1);
  }
});

test('the pinned serving version is replaced once and recorded', async () => {
  const setup = unreadableHarness(servingPinned);
  const ancestry = [];
  const receipt = await publish('learn', SHA, setup.out, {
    ...setup.options,
    config: pin(),
    env: { ...ENABLED, SERVING_OBSERVED_SHA: LIVE },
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

test('Admin and Git accept only their own release tag for the selected source', () => {
  const policy = {
    productionPublicationHold: () => undefined,
    switchboardHold: () => undefined,
  };
  const tag = (app) => `refs/tags/release/${app}/${SHA.slice(0, 12)}`;
  for (const [app, other] of [
    ['admin', 'git'],
    ['git', 'admin'],
  ]) {
    const ref = tag(app);
    assert.equal(
      servingPublicationHold(app, policy, { ref, source: SHA }),
      undefined,
      app
    );
    for (const options of [
      { ref },
      { ref, source: LIVE },
      { ref: ref + '0', source: SHA },
      { ref: tag(other), source: SHA },
      { ref: tag('track'), source: SHA },
      { ref: 'refs/heads/production', source: SHA },
    ])
      assert.match(
        servingPublicationHold(app, policy, options),
        /held:/,
        `${app} ${options.ref}`
      );
  }
  assert.equal(
    servingPublicationHold(
      'admin',
      { ...policy, switchboardHold: () => 'disabled' },
      { ref: tag('admin'), source: SHA }
    ),
    'disabled'
  );
});

test('main builds reject other branches and missing refs', () => {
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

test('a version-only hand-uploaded pin matches the deployment readback, not build-info', async () => {
  const { out, options } = harness();
  const run = (handUploadedBaseline) =>
    publish('learn', SHA, out, {
      ...options,
      requireMatchingOrigin: true,
      config: { ...SERVING_WORKERS.learn, probes: [''], handUploadedBaseline },
    });
  const reason = 'build-info answers from web';
  for (const baseline of [
    { versionId: CANDIDATE, reason },
    { versionId: OTHER, reason },
    { versionId: 'not-a-version', reason },
    { reason },
    { versionId: SERVING, reason: '  ' },
  ])
    await assert.rejects(
      run(baseline),
      /does not prove the active Worker version/
    );
  const accepted = await run({ versionId: SERVING, reason });
  assert.equal(accepted.outcome, 'published');
  const step = accepted.steps.find(
    (entry) => entry.step === 'hand-uploaded-baseline-accepted'
  );
  assert.equal(step?.servingVersion, SERVING);
  assert.equal(step?.live, LIVE);
});

test('a failed release goes back to a hand upload only when its commit is known', async () => {
  const baseline = { versionId: SERVING, reason: 'hand upload' };
  for (const [commit, error, left] of [
    [LIVE, /did not serve$/, SERVING],
    [
      undefined,
      /did not serve.*a hand upload and its source is unknown/,
      CANDIDATE,
    ],
  ]) {
    const { state, out, options } = harness({ assignThrows: true });
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        requireMatchingOrigin: true,
        config: {
          ...SERVING_WORKERS.learn,
          probes: [''],
          handUploadedBaseline: { ...baseline, commit },
        },
      }),
      error
    );
    assert.deepEqual(state.deployment.versions, [
      { version_id: left, percentage: 100 },
    ]);
  }
});

test('a version-only pin still needs a build commit for the source decision', () => {
  const baseline = {
    versionId: SERVING,
    reason: 'build-info answers from web',
  };
  assert.equal(handUploadedBaselineAccepted(baseline, LIVE, SERVING), true);
  assert.equal(handUploadedBaselineAccepted(baseline, LIVE, CANDIDATE), false);
  assert.equal(
    handUploadedBaselineAccepted(baseline, undefined, SERVING),
    false
  );
  assert.equal(
    handUploadedBaselineAccepted(baseline, 'not-a-sha', SERVING),
    false
  );
  // A pinned commit keeps requiring build-info to report it.
  const committed = { ...baseline, commit: SHA };
  assert.equal(handUploadedBaselineAccepted(committed, LIVE, SERVING), false);
  assert.equal(handUploadedBaselineAccepted(committed, SHA, SERVING), true);
});

test('a malformed hand-uploaded pin is never accepted', () => {
  const reason = 'build-info answers from web';
  // No version id: nothing ties the pin to the serving version.
  assert.equal(
    handUploadedBaselineAccepted({ reason }, LIVE, undefined),
    false
  );
  // A version id that is not a Worker version UUID, even when it matches.
  assert.equal(
    handUploadedBaselineAccepted(
      { versionId: 'not-a-version', reason },
      LIVE,
      'not-a-version'
    ),
    false
  );
  // An empty commit is a commit pin that no build-info can report.
  assert.equal(
    handUploadedBaselineAccepted(
      { versionId: SERVING, commit: '', reason },
      LIVE,
      SERVING
    ),
    false
  );
  // A blank reason fails closed.
  assert.equal(
    handUploadedBaselineAccepted(
      { versionId: SERVING, reason: ' ' },
      LIVE,
      SERVING
    ),
    false
  );
});
