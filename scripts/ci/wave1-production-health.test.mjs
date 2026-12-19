import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  HEALTH_DEFAULTS,
  HEALTH_TARGETS,
  gateOrRollBack,
  healthGate,
  minimumGateMs,
} from './wave1-production-health.mjs';
import { UPLOAD_BUDGET_MS } from './wave1-native-production.mjs';
import {
  PUBLICATION_FAILURE_REASONS,
  ProductionPublicationError,
  productionFailureMessage,
} from './wave1-native-upload-error.mjs';
import {
  SWITCH_WORST_CASE_MS,
  stagedSmoke,
  stageSmokeSwitch,
} from './wave1-staged-publish.mjs';
import {
  provenLiveSha,
  supersedingSha,
} from './wave1-production-supersede.mjs';

const sha = 'a'.repeat(40);
const older = 'b'.repeat(40);
const third = 'c'.repeat(40);
const profiles = JSON.parse(
  readFileSync(new URL('./wave1-native-profiles.json', import.meta.url))
);
const noSleep = async () => {};

// The app a public URL reaches: <app>.tuturuuu.com or tuturuuu.com/<app>.
function appOf(url) {
  const { hostname, pathname } = new URL(url);
  return hostname === 'tuturuuu.com'
    ? pathname.split('/')[1]
    : hostname.split('.')[0];
}

// A public edge whose answers come from `answer(url, call)`.
function edge(answer) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const result = answer(url, calls.length);
    if (result === 'network-error') {
      throw new TypeError('fetch failed');
    }
    if (result === 'timeout') {
      const error = new Error('timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    if (typeof result === 'number')
      return new Response('x', { status: result });
    if (typeof result === 'string')
      return Response.json({ commitHash: result, appName: appOf(url) });
    return new Response(null, {
      status: result.status,
      headers: result.location ? { location: result.location } : {},
    });
  };
  return { fetcher, calls };
}

const healthy = (commit) =>
  edge((url) =>
    url.includes('/api/build-info')
      ? commit
      : { status: 307, location: 'https://tuturuuu.com/login' }
  );

test('every wave-1 app probes its canonical host first', () => {
  for (const [app, targets] of Object.entries(HEALTH_TARGETS)) {
    assert.ok(profiles.apps[app], app);
    assert.equal(
      targets.buildInfo[0],
      `https://${profiles.apps[app].canonicalHost}`
    );
  }
});

test('the gate passes after consecutive healthy rounds', async () => {
  const { fetcher } = healthy(sha);
  const gate = await healthGate({
    app: 'mail',
    expected: sha,
    fetcher,
    sleep: noSleep,
    rounds: 3,
  });
  assert.equal(gate.healthy, true);
  assert.equal(gate.probes.length, 3);
});

test('the previous commit may answer only while the new version propagates', async () => {
  let round = 0;
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info'))
      return { status: 307, location: 'https://tuturuuu.com/login' };
    round = Number(new URL(url).searchParams.get('ttr-health'));
    return round < 2 ? older : sha;
  });
  const gate = await healthGate({
    app: 'mail',
    expected: sha,
    fetcher,
    sleep: noSleep,
    rounds: 2,
    propagationRounds: 3,
  });
  assert.equal(gate.healthy, true);
  assert.equal(round, 3);
});

for (const [name, answer, message] of [
  ['a 5xx', (url) => (url.includes('/login') ? 502 : sha), /answered 502/],
  ['a timeout', (url) => (url.includes('/login') ? 'timeout' : sha), /timeout/],
  ['a stale commit', () => older, /reports b{40}, expected a{40}/],
  [
    'build-info without a commit',
    (url) => (url.includes('/api/build-info') ? { status: 200 } : 307),
    /reported no commit/,
  ],
]) {
  test(`the gate fails on ${name}`, async () => {
    const { fetcher } = edge(answer);
    const gate = await healthGate({
      app: 'mail',
      expected: sha,
      fetcher,
      sleep: noSleep,
      rounds: 2,
      propagationRounds: 2,
    });
    assert.equal(gate.healthy, false);
    assert.match(gate.failure, message);
  });
}

test('a commit that flips back to older resets confirmations and fails closed when never stable', async () => {
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info')) return 307;
    return Number(new URL(url).searchParams.get('ttr-health')) === 0
      ? sha
      : older;
  });
  const gate = await healthGate({
    app: 'mail',
    expected: sha,
    previousSha: older,
    fetcher,
    sleep: noSleep,
    rounds: 3,
    propagationRounds: 5,
  });
  assert.equal(gate.healthy, false);
  assert.equal(
    gate.reason,
    PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
  );
  assert.equal(gate.confirmations, 0);
  assert.match(gate.failure, /reports b{40}, expected a{40}/);
});

function virtualClock() {
  let time = 0;
  const sleeps = [];
  return {
    now: () => time,
    sleeps,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
  };
}

test('health defaults fit within upload budget alongside switch worst case', () => {
  assert.equal(HEALTH_DEFAULTS.consecutiveConfirmations, 3);
  assert.ok(
    HEALTH_DEFAULTS.windowMs >= 6 * 60_000 &&
      HEALTH_DEFAULTS.windowMs <= 8 * 60_000
  );
  assert.ok(HEALTH_DEFAULTS.maxAttempts >= 20);
  assert.ok(SWITCH_WORST_CASE_MS + minimumGateMs() < UPLOAD_BUDGET_MS);
});

test('propagation flip between old and new SHA across endpoints passes after N consecutive confirmations with backoff', async () => {
  // Reproduces the mail/apps edge propagation flip sequence:
  // round 0: both older; round 1: host sha / apex older; round 2: both sha;
  // round 3: host older / apex sha (resets counter); rounds 4-6: both sha (3 consecutive -> pass).
  const schedule = [
    { host: older, apex: older },
    { host: sha, apex: older },
    { host: sha, apex: sha },
    { host: older, apex: sha },
    { host: sha, apex: sha },
    { host: sha, apex: sha },
    { host: sha, apex: sha },
  ];
  const clock = virtualClock();
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info')) return 307;
    const round = Number(new URL(url).searchParams.get('ttr-health'));
    const entry = schedule[round] ?? { host: sha, apex: sha };
    return new URL(url).hostname === 'tuturuuu.com' ? entry.apex : entry.host;
  });
  const gate = await healthGate({
    app: 'mail',
    expected: sha,
    previousSha: older,
    fetcher,
    sleep: clock.sleep,
    now: clock.now,
  });
  assert.equal(gate.healthy, true);
  assert.equal(gate.attempts, 7);
  assert.equal(gate.confirmations, 3);
  assert.deepEqual(gate.lastObserved, {
    'https://mail.tuturuuu.com/api/build-info': sha,
    'https://tuturuuu.com/mail/api/build-info': sha,
  });
  // Backoff grew on non-converged probes (5000 -> 7500 -> 11250) and used
  // confirmation interval (10000) between consecutive matches.
  assert.deepEqual(clock.sleeps, [5000, 7500, 10000, 11250, 10000, 10000]);
});

test('counter reset requires a full N consecutive confirmations after any flip', async () => {
  // Rounds 0,1 match (2 of 3); round 2 flips to older (resets to 0);
  // rounds 3,4 match (only 2 of 3); round 5 flips to older (resets to 0);
  // maxAttempts=6 stops before 3 consecutive confirmations can occur.
  const commits = [sha, sha, older, sha, sha, older];
  const clock = virtualClock();
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info')) return 307;
    const round = Number(new URL(url).searchParams.get('ttr-health'));
    return commits[round] ?? older;
  });
  const gate = await healthGate({
    app: 'apps',
    expected: sha,
    previousSha: older,
    fetcher,
    sleep: clock.sleep,
    now: clock.now,
    consecutiveConfirmations: 3,
    maxAttempts: 6,
  });
  assert.equal(gate.healthy, false);
  assert.equal(gate.attempts, 6);
  assert.equal(gate.confirmations, 0);
  assert.equal(
    gate.reason,
    PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
  );
});

test('never-stable propagation fails closed at the deadline, rolls back, and classifies the failure', async () => {
  const clock = virtualClock();
  const plane = controlPlane([{ version_id: 'new', percentage: 100 }]);
  const record = {
    state: 'switched',
    versionId: 'new',
    servingSha: older,
    rollback: {
      id: 'd-preimage',
      versions: [{ version_id: 'old', percentage: 100 }],
    },
  };
  let rolledBack = false;
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info')) return 307;
    if (rolledBack) return older;
    return new URL(url).hostname === 'tuturuuu.com' ? older : sha;
  });
  const origRequest = plane.request;
  const request = async (url, token, body) => {
    const res = await origRequest(url, token, body);
    if (body) rolledBack = true;
    return res;
  };
  await assert.rejects(
    gateOrRollBack({
      app: 'mail',
      sha,
      record,
      save: () => {},
      script: 'https://api.example/script',
      token: 'deploy',
      rollbackGuard: async () => {},
      request,
      healthFetcher: fetcher,
      sleep: clock.sleep,
      options: {
        now: clock.now,
        windowMs: 60_000,
        initialIntervalMs: 5_000,
        maxIntervalMs: 20_000,
      },
    }),
    (error) => {
      assert.ok(error instanceof ProductionPublicationError);
      assert.match(error.message, /uploadFailure=health-propagation-timeout/);
      assert.match(error.message, /rolled back to deployment d-preimage/);
      assert.equal(
        error.uploadFailure.reason,
        PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
      );
      assert.equal(error.uploadFailure.rollbackState, 'restored');
      assert.ok(error.uploadFailure.attempts >= 3);
      assert.deepEqual(error.uploadFailure.observed, {
        'https://mail.tuturuuu.com/api/build-info': sha,
        'https://tuturuuu.com/mail/api/build-info': older,
      });
      const logLine = productionFailureMessage(error);
      assert.match(logLine, /uploadFailure=health-propagation-timeout/);
      assert.match(logLine, new RegExp(older));
      assert.match(logLine, /attempts=/);
      return true;
    }
  );
  assert.equal(record.state, 'rolled-back');
  assert.equal(
    record.uploadFailure.reason,
    PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
  );
  assert.equal(record.rollbackResult.state, 'restored');
  assert.equal(record.rollbackResult.inactiveCandidateId, 'new');
  // Backoff never slept past the 60 s window (plus rollback re-probe).
  assert.ok(clock.sleeps.some((ms) => ms === 5000));
  assert.ok(clock.sleeps.some((ms) => ms === 7500));
});

test('unexpected third SHA fails closed immediately without waiting out the window', async () => {
  const clock = virtualClock();
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info')) return 307;
    return new URL(url).hostname === 'tuturuuu.com' ? third : sha;
  });
  const gate = await healthGate({
    app: 'apps',
    expected: sha,
    previousSha: older,
    fetcher,
    sleep: clock.sleep,
    now: clock.now,
    windowMs: 7 * 60_000,
  });
  assert.equal(gate.healthy, false);
  assert.equal(gate.attempts, 1);
  assert.deepEqual(clock.sleeps, []);
  assert.equal(gate.reason, PUBLICATION_FAILURE_REASONS.HEALTH_UNEXPECTED_SHA);
  assert.match(gate.failure, new RegExp(`reports ${third}, expected ${sha}`));
  assert.equal(
    gate.lastObserved['https://tuturuuu.com/apps/api/build-info'],
    third
  );
});

test('unexpected third SHA without explicit previousSha still fails closed immediately on divergence', async () => {
  const clock = virtualClock();
  const { fetcher } = edge((url) => {
    if (!url.includes('/api/build-info')) return 307;
    const round = Number(new URL(url).searchParams.get('ttr-health'));
    return round === 0 ? older : third;
  });
  const gate = await healthGate({
    app: 'apps',
    expected: sha,
    fetcher,
    sleep: clock.sleep,
    now: clock.now,
  });
  assert.equal(gate.healthy, false);
  assert.equal(gate.attempts, 2);
  assert.equal(gate.reason, PUBLICATION_FAILURE_REASONS.HEALTH_UNEXPECTED_SHA);
});

test('single transient fetch error resets confirmations, retries with backoff, and passes once stable', async () => {
  // Round 0: sha (1/3); round 1: transient network error (resets to 0);
  // rounds 2,3,4: sha (3 consecutive -> pass).
  const clock = virtualClock();
  const { fetcher } = edge((url) => {
    const round = Number(new URL(url).searchParams.get('ttr-health'));
    if (round === 1 && url.includes('/api/build-info')) return 'network-error';
    return url.includes('/api/build-info') ? sha : 307;
  });
  const gate = await healthGate({
    app: 'mail',
    expected: sha,
    previousSha: older,
    fetcher,
    sleep: clock.sleep,
    now: clock.now,
    consecutiveConfirmations: 3,
  });
  assert.equal(gate.healthy, true);
  assert.equal(gate.attempts, 5);
  assert.equal(gate.confirmations, 3);
  assert.deepEqual(clock.sleeps, [10000, 5000, 10000, 10000]);
});

test('malformed commit, malicious appName, invalid config, and concurrent timeout + third SHA fail closed', async () => {
  const secret = 'Bearer-super-secret-value';
  const badCommit = await healthGate({
    app: 'mail',
    expected: sha,
    previousSha: older,
    fetcher: async (url) =>
      url.includes('/api/build-info')
        ? Response.json({ commitHash: `not-a-sha-${secret}`, appName: 'mail' })
        : new Response(null, { status: 307 }),
    sleep: noSleep,
  });
  assert.equal(badCommit.healthy, false);
  assert.match(badCommit.failure, /reported invalid commit/);
  assert.equal(badCommit.failure.includes(secret), false);

  const badApp = await healthGate({
    app: 'mail',
    expected: sha,
    previousSha: older,
    fetcher: async (url) =>
      url.includes('/api/build-info')
        ? Response.json({ commitHash: sha, appName: `evil\n${secret}` })
        : new Response(null, { status: 307 }),
    sleep: noSleep,
  });
  assert.equal(badApp.healthy, false);
  assert.match(badApp.failure, /reports app invalid-app, expected mail/);
  assert.equal(badApp.failure.includes(secret), false);

  // Third SHA on one endpoint fails immediately even when another endpoint times out.
  const mixed = await healthGate({
    app: 'mail',
    expected: sha,
    previousSha: older,
    fetcher: edge((url) =>
      url.includes('tuturuuu.com/mail')
        ? third
        : url.includes('/api/build-info')
          ? 'timeout'
          : 307
    ).fetcher,
    sleep: noSleep,
  });
  assert.equal(mixed.healthy, false);
  assert.equal(mixed.attempts, 1);
  assert.equal(mixed.reason, PUBLICATION_FAILURE_REASONS.HEALTH_UNEXPECTED_SHA);

  await assert.rejects(
    healthGate({
      app: 'mail',
      expected: sha,
      intervalMs: Number.NaN,
      sleep: noSleep,
    }),
    /non-negative finite/
  );
  await assert.rejects(
    healthGate({
      app: 'mail',
      expected: sha,
      previousSha: 'not-hex',
      sleep: noSleep,
    }),
    /40-hex commit SHA/
  );
});

test('gateOrRollBack persists rollbackResult before rollbackHealth and bounds rollbackHealth attempts', async () => {
  const clock = virtualClock();
  const plane = controlPlane([{ version_id: 'new', percentage: 100 }]);
  const record = {
    state: 'switched',
    versionId: 'new',
    servingSha: older,
    rollback: {
      id: 'd-pre',
      versions: [{ version_id: 'old', percentage: 100 }],
    },
  };
  let savedRollbackState = null;
  let sawRollbackHealthCall = false;
  const save = () => {
    if (record.rollbackResult?.state === 'restored' && !sawRollbackHealthCall) {
      savedRollbackState = record.rollbackResult.state;
    }
  };
  const fetcher = async (url) => {
    if (record.rollbackResult?.state === 'restored') {
      sawRollbackHealthCall = true;
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    return url.includes('/api/build-info')
      ? Response.json({ commitHash: third, appName: 'mail' })
      : new Response(null, { status: 307 });
  };
  await assert.rejects(
    gateOrRollBack({
      app: 'mail',
      sha,
      record,
      save,
      script: 'https://api.example/script',
      token: 'deploy',
      rollbackGuard: async () => {},
      request: plane.request,
      healthFetcher: fetcher,
      sleep: clock.sleep,
      options: { now: clock.now },
    }),
    /uploadFailure=health-unexpected-sha/
  );
  assert.equal(savedRollbackState, 'restored');
  assert.equal(record.rollbackHealth.healthy, false);
  assert.ok(record.rollbackHealth.attempts <= 6);
});

test('the staged smoke checks release-recipe cases through the override', async () => {
  const cases = profiles.apps.calendar.releaseRecipe.smokeSpec.cases;
  const pass = await stagedSmoke({
    app: 'calendar',
    sha,
    worker: 'tuturuuu-calendar',
    versionId: 'v',
    cases,
    fetcher: healthy(sha).fetcher,
    sleep: noSleep,
  });
  assert.equal(pass.passed, true);
  const elsewhere = await stagedSmoke({
    app: 'calendar',
    sha,
    worker: 'tuturuuu-calendar',
    versionId: 'v',
    cases,
    fetcher: edge((url) =>
      url.includes('/api/build-info')
        ? sha
        : { status: 307, location: 'https://evil.example/x' }
    ).fetcher,
    sleep: noSleep,
  });
  assert.equal(elsewhere.passed, false);
  assert.match(elsewhere.failure, /expected https:\/\/tuturuuu\.com/);
  const wrongStatus = await stagedSmoke({
    app: 'calendar',
    sha,
    worker: 'tuturuuu-calendar',
    versionId: 'v',
    cases,
    fetcher: edge((url) => (url.includes('/api/build-info') ? sha : 200))
      .fetcher,
    sleep: noSleep,
  });
  assert.match(wrongStatus.failure, /answered 200, expected 307/);
});

function controlPlane(initial) {
  const state = { split: initial, writes: [] };
  const request = async (url, _token, body) => {
    if (body) {
      state.writes.push(body.versions);
      state.split = body.versions;
      state.onWrite?.(state);
      return { success: true, result: {} };
    }
    return {
      success: true,
      result: { deployments: [{ versions: state.split }] },
    };
  };
  return { state, request };
}

const baseRecord = () => ({
  state: 'uploaded-version',
  versionId: 'new',
  rollback: { id: 'd', versions: [{ version_id: 'old', percentage: 100 }] },
});

test('a split serving deployment is refused before any write', async () => {
  const { state, request } = controlPlane([]);
  const record = baseRecord();
  record.rollback.versions = [
    { version_id: 'old', percentage: 50 },
    { version_id: 'other', percentage: 50 },
  ];
  await assert.rejects(
    stageSmokeSwitch({
      app: 'calendar',
      sha,
      worker: 'tuturuuu-calendar',
      record,
      save: () => {},
      script: 'https://api.example/script',
      token: 'deploy',
      rollbackGuard: async () => {},
      request,
      cases: [],
      sleep: noSleep,
    }),
    /one version serving 100%/
  );
  assert.deepEqual(state.writes, []);
});

const deployment = (versions) => ({ versions });
const compare = (status) => (url) => Response.json(comparisonFor(url, status));
const env = { GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 't' };

test('the serving SHA must be proven, never assumed', async () => {
  const readVersion = async () => ({ annotations: {} });
  await assert.rejects(
    provenLiveSha({
      deployment: deployment([
        { version_id: 'x', percentage: 90 },
        { version_id: 'y', percentage: 10 },
      ]),
      readVersion,
    }),
    /split across versions/
  );
  await assert.rejects(
    provenLiveSha({
      deployment: deployment([{ version_id: 'x', percentage: 100 }]),
      readVersion,
    }),
    /no source SHA and no accepted receipt/
  );
  assert.equal(
    await provenLiveSha({
      deployment: deployment([{ version_id: 'x', percentage: 100 }]),
      readVersion,
      baseline: { versionId: 'x', sha: older },
    }),
    older
  );
  await assert.rejects(
    provenLiveSha({
      deployment: deployment([{ version_id: 'x', percentage: 100 }]),
      readVersion,
      baseline: { versionId: 'other', sha: older },
    }),
    /no accepted receipt/
  );
});

test('a newer serving SHA supersedes; an older one proceeds; diverged refuses', async () => {
  const input = (status) => ({
    env,
    sha,
    deployment: deployment([{ version_id: 'x', percentage: 100 }]),
    readVersion: async () => ({ annotations: { 'workers/message': older } }),
    fetcher: compare(status),
  });
  assert.deepEqual(await supersedingSha(input('ahead')), {
    live: older,
    newer: older,
  });
  assert.deepEqual(await supersedingSha(input('behind')), {
    live: older,
    newer: null,
  });
  await assert.rejects(supersedingSha(input('diverged')), /production history/);
});

// A staged Finance edge: build-info JSON with headers, mount 307 to login.
test('runtimeHeader matches the apps whose start-bridge config sets the header', () => {
  for (const [app, targets] of Object.entries(HEALTH_TARGETS)) {
    let source = '';
    try {
      source = readFileSync(
        new URL(`../../apps/${app}/start-bridge.config.ts`, import.meta.url),
        'utf8'
      );
    } catch {}
    assert.equal(
      targets.runtimeHeader,
      /x-tuturuuu-runtime['"],\s*['"]native/.test(source),
      `${app}: update runtimeHeader when its source starts emitting the header`
    );
  }
});
