import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFERRED_STEP,
  decideReviewRetry,
  deferredMarker,
  FAILURE_LIMIT,
  failureStreak,
  MAX_JOB_READS,
  runMode,
} from './review-queue-decision.mjs';

const NOW = Date.parse('2026-12-19T00:00:00Z');
const run = (id, mode, conclusion = 'success', extra = {}) => ({
  id,
  status: 'completed',
  conclusion,
  event: 'workflow_dispatch',
  display_title: `Mobile Store Deployment (${mode})`,
  updated_at: '2026-12-01T00:00:00Z',
  ...extra,
});
const iosJob = (mode, conclusion, deferred) => ({
  name:
    mode === 'release'
      ? 'Upload iOS to TestFlight'
      : 'Retry latest eligible TestFlight review',
  conclusion,
  steps: [
    { name: 'Checkout code', conclusion: 'success' },
    { name: DEFERRED_STEP, conclusion: deferred ? 'success' : 'skipped' },
  ],
});
const jobsFrom = (byId) => {
  const reads = [];
  const readJobs = async (id) => {
    reads.push(id);
    return byId[id] ?? [];
  };
  return { readJobs, reads };
};

test('only release and review-retry dispatch runs count', () => {
  assert.equal(runMode(run(1, 'release')), 'release');
  assert.equal(runMode(run(1, 'retry_ios_review')), 'retry_ios_review');
  for (const mode of ['release_ios_internal', 'macos_listing', 'other'])
    assert.equal(runMode(run(1, mode)), null, mode);
  assert.equal(runMode({ ...run(1, 'release'), event: 'push' }), null);
  assert.equal(
    runMode({ ...run(1, 'release'), display_title: 'x (release)' }),
    null
  );
});

test('a deferred marker counts even when the iOS job fails afterwards', () => {
  const release = run(1, 'release');
  assert.equal(
    deferredMarker(release, [iosJob('release', 'success', true)]),
    true
  );
  assert.equal(
    deferredMarker(release, [iosJob('release', 'success', false)]),
    false
  );
  // A verify step that deferred and then failed still recorded the marker.
  assert.equal(
    deferredMarker(release, [iosJob('release', 'failure', true)]),
    true
  );
  for (const conclusion of ['failure', 'skipped', 'cancelled'])
    assert.equal(
      deferredMarker(release, [iosJob('release', conclusion, false)]),
      null,
      conclusion
    );
  assert.equal(deferredMarker(release, []), null);
  // The retry job's marker does not stand for a release run.
  assert.equal(
    deferredMarker(release, [iosJob('retry_ios_review', 'success', true)]),
    null
  );
});
test('nothing deferred means no dispatch and no store credential use', async () => {
  const { readJobs } = jobsFrom({
    2: [iosJob('release', 'success', false)],
    1: [iosJob('release', 'success', true)],
  });
  const decision = await decideReviewRetry(
    [run(1, 'release'), run(2, 'release')],
    readJobs,
    NOW
  );
  assert.equal(decision.dispatch, false);
  assert.equal(decision.alert, 'none');
});

test('a deferred review in the newest successful iOS run dispatches', async () => {
  const { readJobs, reads } = jobsFrom({
    3: [iosJob('retry_ios_review', 'failure', false)],
    2: [iosJob('release', 'skipped', false)],
    1: [iosJob('release', 'success', true)],
  });
  const decision = await decideReviewRetry(
    [
      run(1, 'release'),
      run(2, 'release'),
      run(3, 'retry_ios_review', 'failure'),
    ],
    readJobs,
    NOW
  );
  assert.equal(decision.dispatch, true);
  assert.match(decision.reason, /run 1 deferred/u);
  assert.deepEqual(reads, [3, 2, 1]);
});

test('a retry that submitted the review ends the waiting', async () => {
  const { readJobs } = jobsFrom({
    2: [iosJob('retry_ios_review', 'success', false)],
    1: [iosJob('release', 'success', true)],
  });
  const decision = await decideReviewRetry(
    [run(1, 'release'), run(2, 'retry_ios_review')],
    readJobs,
    NOW
  );
  assert.equal(decision.dispatch, false);
});

test('in-flight and non-store runs are ignored', async () => {
  const { readJobs, reads } = jobsFrom({
    1: [iosJob('release', 'success', true)],
  });
  const decision = await decideReviewRetry(
    [
      run(1, 'release'),
      { ...run(5, 'release'), status: 'in_progress', conclusion: null },
      run(4, 'macos_listing'),
      run(3, 'release_ios_internal'),
    ],
    readJobs,
    NOW
  );
  assert.equal(decision.dispatch, true);
  assert.deepEqual(reads, [1]);
});

test('job reads per decision are bounded', async () => {
  const runs = Array.from({ length: 30 }, (_, i) => run(i + 1, 'release'));
  const { readJobs, reads } = jobsFrom({});
  const decision = await decideReviewRetry(runs, readJobs, NOW);
  assert.equal(decision.dispatch, false);
  assert.equal(reads.length, MAX_JOB_READS);
});

test('three failed retries in a row stop the queue and alert once', async () => {
  const runs = [
    run(1, 'release'),
    run(2, 'retry_ios_review', 'failure'),
    run(3, 'retry_ios_review', 'cancelled'),
    run(4, 'release', 'failure'),
    run(5, 'retry_ios_review', 'timed_out'),
    run(6, 'retry_ios_review', 'failure', {
      updated_at: '2026-12-18T23:30:00Z',
    }),
  ];
  assert.equal(failureStreak(runs), FAILURE_LIMIT);
  const { readJobs, reads } = jobsFrom({
    1: [iosJob('release', 'success', true)],
  });
  const decision = await decideReviewRetry(runs, readJobs, NOW);
  assert.equal(decision.dispatch, false);
  assert.equal(decision.alert, 'failing');
  // A stopped queue reads no job details at all.
  assert.deepEqual(reads, []);
  // Later queue runs stay stopped without posting the alert again.
  const later = await decideReviewRetry(
    runs,
    readJobs,
    NOW + 3 * 60 * 60 * 1000
  );
  assert.equal(later.dispatch, false);
  assert.equal(later.alert, 'none');
});
test('two failures still retry; a success clears the streak', async () => {
  const two = [
    run(1, 'release'),
    run(2, 'retry_ios_review', 'failure'),
    run(3, 'retry_ios_review', 'failure'),
  ];
  assert.equal(failureStreak(two), 2);
  const { readJobs } = jobsFrom({
    1: [iosJob('release', 'success', true)],
  });
  assert.equal((await decideReviewRetry(two, readJobs, NOW)).dispatch, true);

  const cleared = [
    run(1, 'retry_ios_review', 'failure'),
    run(2, 'retry_ios_review', 'failure'),
    run(3, 'retry_ios_review', 'failure'),
    run(4, 'release'),
  ];
  assert.equal(failureStreak(cleared), 0);
});

test('a success that ends a stop reports recovery, routine successes do not', async () => {
  const stopped = [
    run(1, 'retry_ios_review', 'failure'),
    run(2, 'retry_ios_review', 'failure'),
    run(3, 'retry_ios_review', 'failure'),
  ];
  const { readJobs } = jobsFrom({});
  for (const mode of ['release', 'retry_ios_review']) {
    const fix = run(4, mode, 'success', { updated_at: '2026-12-18T23:30:00Z' });
    const decision = await decideReviewRetry([...stopped, fix], readJobs, NOW);
    assert.equal(decision.alert, 'recovered', mode);
    // Hours later the recovery is not posted again.
    assert.equal(
      (await decideReviewRetry([...stopped, fix], readJobs, NOW + 3 * 3.6e6))
        .alert,
      'none',
      mode
    );
  }
  // A routine successful retry with no stop before it sends nothing.
  const routine = run(2, 'retry_ios_review', 'success', {
    updated_at: '2026-12-18T23:30:00Z',
  });
  assert.equal(
    (await decideReviewRetry([run(1, 'release'), routine], readJobs, NOW))
      .alert,
    'none'
  );
});
test('a deferred review is recorded as a step output', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { recordExternalReviewDeferred } =
    await import('./review-queue-decision.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'review-deferred-'));
  const output = join(dir, 'output');
  try {
    recordExternalReviewDeferred({ GITHUB_OUTPUT: output });
    assert.equal(readFileSync(output, 'utf8'), 'external_review=deferred\n');
    // Outside Actions it writes nothing.
    recordExternalReviewDeferred({});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function distributeWithOutput(apple, config) {
  const { mkdtempSync, readFileSync, rmSync, existsSync } =
    await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { distributeTestFlightBuild } = await import('./verify-store.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'review-distribute-'));
  const output = join(dir, 'output');
  const saved = process.env.GITHUB_OUTPUT;
  process.env.GITHUB_OUTPUT = output;
  try {
    await distributeTestFlightBuild(apple, 'app', 'build', config);
    return existsSync(output) ? readFileSync(output, 'utf8') : '';
  } finally {
    if (saved === undefined) delete process.env.GITHUB_OUTPUT;
    else process.env.GITHUB_OUTPUT = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}

const GROUPS = [
  { id: 'internal', attributes: { name: 'Team', isInternalGroup: true } },
  { id: 'external', attributes: { name: 'External', isInternalGroup: false } },
];
const CONFIG = { enabled: 'true', groups: 'all', externalGroups: 'External' };
// Both groups are already assigned, so distribution goes straight to review.
function fakeApple(routes) {
  return async (path) => {
    if (path.startsWith('/v1/apps/app/betaGroups')) return { data: GROUPS };
    if (path === '/v1/builds/build?include=betaGroups')
      return {
        data: {
          relationships: {
            betaGroups: { data: GROUPS.map(({ id }) => ({ id })) },
          },
        },
      };
    for (const [prefix, body] of routes)
      if (path.startsWith(prefix)) return body;
    throw new Error(`Unexpected App Store Connect request: ${path}`);
  };
}

test('verify-store records a review deferred behind another build', async () => {
  const apple = fakeApple([
    ['/v1/betaAppReviewSubmissions?', { data: [] }],
    [
      '/v1/builds/build?include=preReleaseVersion',
      { data: { relationships: { preReleaseVersion: { data: { id: 'v' } } } } },
    ],
    [
      '/v1/builds?',
      {
        data: [
          {
            id: 'older',
            relationships: { preReleaseVersion: { data: { id: 'v' } } },
          },
        ],
      },
    ],
  ]);
  assert.equal(
    await distributeWithOutput(apple, CONFIG),
    'external_review=deferred\n'
  );
});

test('verify-store records nothing when the review is submitted', async () => {
  const apple = fakeApple([
    [
      '/v1/betaAppReviewSubmissions?',
      { data: [{ attributes: { betaReviewState: 'WAITING_FOR_REVIEW' } }] },
    ],
  ]);
  assert.equal(await distributeWithOutput(apple, CONFIG), '');
});

test('verify-store records an external build whose notes are unavailable', async () => {
  const { BetaHistoryUnavailableError } =
    await import('./build-test-notes.mjs');
  const apple = fakeApple([
    ['/v1/builds/build/betaBuildLocalizations', { data: [] }],
  ]);
  const loadTestNotes = async () => {
    throw new BetaHistoryUnavailableError('history unavailable');
  };
  assert.equal(
    await distributeWithOutput(apple, { ...CONFIG, loadTestNotes }),
    'external_review=deferred\n'
  );
  // An internal-only distribution needs no external review.
  assert.equal(
    await distributeWithOutput(apple, {
      ...CONFIG,
      externalGroups: '',
      loadTestNotes,
    }),
    ''
  );
});
