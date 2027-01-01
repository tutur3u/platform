import assert from 'node:assert/strict';
import test from 'node:test';
import { greenJobs } from './main-follow-gate-fixture.mjs';
import {
  checkExactShaGates,
  findNewestGreenMainSha,
  matchInFlightWorkflowRun,
  repeatingFetch,
  REQUIRED_GATE_WORKFLOWS,
  runPlanAndEnqueue,
  runScheduleFastExit,
} from './main-follow-enqueue.mjs';

import { readTrain } from './main-follow-hourly.mjs';
import { interlock } from './main-follow-interlock.mjs';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);

function makeRun(sha, overrides = {}) {
  return {
    id: 100,
    run_number: 10,
    run_attempt: 1,
    head_sha: sha,
    head_branch: 'main',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-16T08:00:00Z',
    repository: { full_name: 'tutur3u/platform' },
    head_repository: { full_name: 'tutur3u/platform' },
    ...overrides,
  };
}

test('requires all four gate workflows (Test w/ coverage job, Security Checks, Type Check, Oxc) on exact SHA', () => {
  assert.deepEqual(REQUIRED_GATE_WORKFLOWS, [
    'turbo-unit-tests.yaml',
    'security-checks.yaml',
    'type-check.yaml',
    'oxc-check.yaml',
  ]);
  const ghAll = (args) =>
    args[1].includes('/jobs')
      ? {
          jobs: greenJobs(),
        }
      : { workflow_runs: [makeRun(SHA_C)] };
  assert.equal(checkExactShaGates({ sha: SHA_C, gh: ghAll }).green, true);

  for (const name of [
    'Run tests and collect coverage',
    'Secret scan',
    'Type Check',
    'Oxlint Lint Check',
    'Oxfmt Format Check',
  ]) {
    const gh = (args) =>
      args[1].includes('/jobs')
        ? { jobs: greenJobs().filter((job) => job.name !== name) }
        : ghAll(args);
    assert.equal(checkExactShaGates({ sha: SHA_C, gh }).green, false, name);
  }
  const rerun = (args) =>
    args[1].includes('oxc-check.yaml')
      ? {
          workflow_runs: [
            makeRun(SHA_C),
            makeRun(SHA_C, { run_attempt: 2, conclusion: 'failure' }),
          ],
        }
      : ghAll(args);
  assert.deepEqual(checkExactShaGates({ sha: SHA_C, gh: rerun }).missing, [
    'oxc-check.yaml',
  ]);

  const ghMissing = (args) =>
    args[1].includes('security-checks.yaml')
      ? { workflow_runs: [] }
      : ghAll(args);
  assert.deepEqual(checkExactShaGates({ sha: SHA_C, gh: ghMissing }).missing, [
    'security-checks.yaml',
  ]);
});

test('M8 + S0b: selects newest main SHA with all four green and re-checks before concluding not green', async () => {
  let checks = 0;
  const gh = (args) => {
    const endpoint = args[1];
    if (endpoint.includes('/jobs')) {
      return {
        jobs: greenJobs(),
      };
    }
    if (endpoint.includes('type-check.yaml')) {
      checks += 1;
      // Pretend SHA_C appears on the 2nd re-check (GitHub API lag).
      return {
        workflow_runs:
          checks >= 2 ? [makeRun(SHA_C), makeRun(SHA_A)] : [makeRun(SHA_A)],
      };
    }
    return { workflow_runs: [makeRun(SHA_C), makeRun(SHA_A)] };
  };
  const git = (args) => {
    if (args[0] === 'rev-list') return `${SHA_C}\n${SHA_B}\n${SHA_A}\n`;
    return '';
  };
  const found = await findNewestGreenMainSha({
    targetSha: SHA_C,
    gh,
    git,
    sleep: async () => {},
    recheckAttempts: 3,
    recheckDelayMs: 1,
  });
  assert.equal(found, SHA_C);
});

test('H5: matches shared-workflow runs strictly by head_branch == release/<app>/<sha12> and event == workflow_dispatch', () => {
  const dispatchedAt = Date.parse('2026-12-16T08:00:00Z');
  const runs = [
    // Another app ('learn') on the SAME shared workflow and SAME SHA — MUST NOT match 'roadmap'!
    makeRun(SHA_C, {
      id: 501,
      event: 'workflow_dispatch',
      head_branch: `release/learn/${SHA_C.slice(0, 12)}`,
      created_at: '2026-12-16T08:00:05Z',
      actor: { login: 'github-actions[bot]' },
    }),
    // Exact matching app tag ref!
    makeRun(SHA_C, {
      id: 502,
      event: 'workflow_dispatch',
      head_branch: `release/roadmap/${SHA_C.slice(0, 12)}`,
      created_at: '2026-12-16T08:00:10Z',
      actor: { login: 'github-actions[bot]' },
    }),
    // A person started the same commit on the same tag a little later.
    makeRun(SHA_C, {
      id: 503,
      event: 'workflow_dispatch',
      head_branch: `release/roadmap/${SHA_C.slice(0, 12)}`,
      created_at: '2026-12-16T08:00:20Z',
      actor: { login: 'release-owner' },
    }),
  ];
  const matched = matchInFlightWorkflowRun(runs, {
    app: 'roadmap',
    sha: SHA_C,
    dispatchedAt,
  });
  assert.equal(matched?.id, 502);
  assert.equal(
    matchInFlightWorkflowRun(runs.slice(2), {
      app: 'roadmap',
      sha: SHA_C,
      dispatchedAt,
    }),
    null
  );
});

test('LOW 1 & LOW 3: requests dedicated tuturuuu-main-follow OIDC audience and exits cleanly on 503 MAIN_FOLLOW_OFF', async () => {
  let requestedAud = '';
  let postCount = 0;
  const res = await runPlanAndEnqueue({
    env: {
      MAIN_FOLLOW_SHA: SHA_C,
      DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.tuturuuu.com',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-bearer',
    },
    gh: (args) =>
      args[1].includes('/jobs')
        ? {
            jobs: greenJobs(),
          }
        : { workflow_runs: [makeRun(SHA_C)] },
    git: () => `${SHA_C}\n`,
    fetch: async (url) => {
      const parsed = new URL(String(url));
      if (parsed.origin === 'https://oidc.test') {
        requestedAud = parsed.searchParams.get('audience') ?? '';
        return Response.json({ value: 'jwt-token' }, { status: 200 });
      }
      postCount += 1;
      return Response.json(
        { error: 'MAIN_FOLLOW_OFF', message: 'MAIN_FOLLOW_OFF' },
        { status: 503 }
      );
    },
    sleep: async () => {},
    log: () => {},
  });
  assert.equal(requestedAud, 'tuturuuu-main-follow');
  assert.equal(postCount, 1);
  assert.equal(res.status, 'off');
  assert.equal(res.hasWork, false);
});

test('N1: treats cancelled Test runs as not green and picks newest SHA where Test+Security+TypeCheck all succeeded', async () => {
  const gh = (args) => {
    const endpoint = args[1];
    if (endpoint.includes('/jobs')) {
      return {
        jobs: greenJobs(),
      };
    }
    if (endpoint.includes('turbo-unit-tests.yaml')) {
      return {
        workflow_runs: [
          // Newest SHA_C had Test cancelled by S0b replacement — NOT green!
          makeRun(SHA_C, { conclusion: 'cancelled' }),
          // Older SHA_B had Test succeed!
          makeRun(SHA_B, { conclusion: 'success' }),
        ],
      };
    }
    // Security Checks & Type Check ran on every SHA (S0b)
    return {
      workflow_runs: [makeRun(SHA_C), makeRun(SHA_B)],
    };
  };
  const git = (args) =>
    args[0] === 'rev-list' ? `${SHA_C}\n${SHA_B}\n${SHA_A}\n` : '';
  const found = await findNewestGreenMainSha({
    targetSha: SHA_C,
    gh,
    git,
    sleep: async () => {},
    recheckAttempts: 1,
    recheckDelayMs: 1,
  });
  assert.equal(found, SHA_B);
});

test('N3: schedule fast-exit makes a single OIDC GET /state and returns due=false when idle or off', async () => {
  let stateCalls = 0;
  const idle = await runScheduleFastExit({
    env: {
      DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.tuturuuu.com',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-bearer',
    },
    fetch: async (url) => {
      const parsed = new URL(String(url));
      if (parsed.origin === 'https://oidc.test') {
        return Response.json({ value: 'jwt-token' }, { status: 200 });
      }
      stateCalls += 1;
      assert.ok(parsed.pathname.endsWith('/v1/main-follow/state'));
      return Response.json({ hasDueWork: false, meta: { stopped: false } });
    },
    log: () => {},
  });
  assert.equal(stateCalls, 1);
  assert.equal(idle.due, false);
});

test('hourly release resumes only for the acknowledged failure after reconciliation', async () => {
  const app = 'roadmap';
  const state = {
    app,
    liveSha: SHA_A,
    lastOutcome: {
      outcome: 'failed',
      finishedAt: 42,
      sha: SHA_B,
    },
  };
  const run = (
    resolved,
    other = {},
    failedRead = '',
    recovery = '',
    publisher = '',
    scheduled = null
  ) =>
    runPlanAndEnqueue({
      train: scheduled ? readTrain(scheduled) : { app },
      sleep: async () => {},
      diffRange: () => [],
      env: {
        MAIN_FOLLOW_RESOLVED: resolved,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        RECOVER_RUN: recovery,
        RECOVER_PUBLISHER: publisher,
        ...scheduled,
        GITHUB_SHA: SHA_C,
        DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.test',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test',
      },
      migrationMarker: async () => SHA_A,
      gh: ([, url]) => {
        if (url.includes('/compare/'))
          return {
            status: 'ahead',
            ahead_by: 1,
            behind_by: 0,
            merge_base_commit: {
              sha: url.includes('/compare/' + SHA_B + '...') ? SHA_B : SHA_A,
            },
          };
        if (url.includes('/jobs')) return { jobs: greenJobs() };
        return { workflow_runs: [makeRun(SHA_C)] };
      },
      git: (args) => {
        if (args[0] === 'merge-base') return args[1];
        if (args[0] === 'show') return '{}';
        if (args[0] === 'diff')
          return args.includes('--') ? '' : 'apps/roadmap/a.ts';
        return SHA_C;
      },
      fetch: async (url, init) => {
        const { hostname, pathname } = new URL(url);
        if (hostname === 'oidc.test') return Response.json({ value: 'token' });
        if (pathname.endsWith('/live/roadmap'))
          return Response.json({
            app,
            currentSha: SHA_A,
            envStopped: failedRead === 'malformed' ? undefined : false,
          });
        if (
          pathname.endsWith('/state') &&
          failedRead &&
          (new URL(url).search ? 'first' : 'last') === failedRead
        )
          return Response.json({ error: 'UNAVAILABLE' }, { status: 503 });
        if (pathname.endsWith('/enqueue')) {
          const payload = JSON.parse(init.body);
          if (payload.deferRecovery) {
            assert.equal(payload.driver, '9');
            assert.equal(payload.publisher, 10);
            state.lastOutcome.deferredBy = '12';
            return Response.json({ applied: true });
          }
          if (state.lastFailedSha)
            assert.equal(payload.items[0].affectedSinceLastFailure, false);
          if (failedRead === 'changed') state.lastOutcome.finishedAt++;
          if (state.queued?.sha !== SHA_C)
            state.queued = {
              sha: SHA_C,
              attempts: 0,
              infraRetries: 0,
              lastError: null,
            };
        }
        return Response.json({
          meta: { stopped: false },
          apps: [state, { app: 'chat', liveSha: SHA_A, ...other }],
          readyCount: state.queued ? 1 : 0,
        });
      },
      log: () => {},
    });
  const key = `roadmap:${SHA_B}:failed:42`;
  await assert.rejects(run(''), /Resolve failed release/u);
  assert.equal(state.queued, undefined);
  await assert.rejects(run(key, {}, 'first'), /state unavailable/u);
  for (const phase of ['dispatching', 'confirming', 'running']) {
    const inFlight = {
      phase,
      workflow: 'satellite-workers-production.yaml',
      sha: SHA_B,
    };
    assert.equal((await run(key, { inFlight })).hasWork, false);
  }
  const timeout = {
    inFlight: null,
    queued: null,
    exhaustedSha: SHA_B,
    lastOutcome: { outcome: 'succeeded', sha: SHA_A },
  };
  // What another app left behind pauses that app only.
  for (const other of [
    { queued: { sha: SHA_B } },
    {
      queued: {
        sha: SHA_B,
        lastError: 'CONFIRM_WINDOW_EXPIRED',
        attempts: 4,
        enqueuedAt: 1,
      },
    },
    { lastOutcome: { outcome: 'failed', sha: SHA_B, finishedAt: 42 } },
    timeout,
  ]) {
    assert.equal((await run(key, other)).hasWork, true);
    assert.equal(state.queued.sha, SHA_C);
    delete state.queued;
  }
  await assert.rejects(run(key, {}, 'last'), /unreadable/u);
  assert.equal(
    (await run(key, { ...timeout, exhaustedSha: null })).hasWork,
    true
  );
  assert.equal(state.queued.sha, SHA_C);
  state.lastOutcome.finishedAt = 43;
  await assert.rejects(run(key), /Resolve failed release/u);

  const idle = {
    inFlight: null,
    queued: null,
    blockedByEnv: false,
    held: false,
    liveDiverged: false,
  };
  const isolated = {
    ...idle,
    lastOutcome: {
      outcome: 'failed',
      sha: SHA_B,
      reason: 'FAILED_BEFORE_WRITE',
      runId: 8,
      finishedAt: 44,
    },
    preWriteFailure: {
      sha: SHA_B,
      runId: 8,
      driverRunId: '7',
      count: 1,
      at: 44,
    },
    lastPublisherFailureAt: 44,
  };
  Object.assign(state, idle, { lastOutcome: null });
  assert.equal((await run('', isolated)).hasWork, true);
  Object.assign(state, isolated);
  assert.equal((await run('')).hasWork, true);
  state.queued = null;
  await assert.rejects(run('', {}, 'malformed'), /Malformed live/u);
  delete state.preWriteFailure;
  for (const failed of [SHA_B, SHA_C]) {
    state.lastOutcome = {
      outcome: 'failed',
      sha: failed,
      reason: 'ENV_DEPLOY_FAILED',
      driverRunId: '9',
      runId: 10,
      finishedAt: 46,
    };
    state.queued = {
      sha: failed,
      attempts: 0,
      infraRetries: 0,
      lastError: 'ENV_DEPLOY_FAILED',
    };
    await assert.rejects(run('', {}, '', '8'), /Resolve failed/u);
    assert.equal((await run('', {}, '', '9')).hasWork, true);
  }
  await assert.rejects(run('', {}, 'changed', '9'), /outcome changed/u);
  state.lastOutcome.sha = SHA_B;
  state.lastFailedSha = SHA_B;
  state.queued.sha = SHA_B;
  state.queued.nextAttemptAt = Date.now() + 900000;
  const initial = { ...state.queued };
  // The latest failed driver stopped at the interlock before dispatch.
  const event = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    MAIN_FOLLOW_APP: app,
    RECOVER_RUN: '11',
    RECOVER_REASON: 'Checked the failed publication',
    RECOVER_PUBLISHER: '10',
  };
  const history = (path) => {
    const runs = path.includes('main-follow-driver')
      ? [
          {
            id: 11,
            status: 'completed',
            head_branch: 'main',
            conclusion: 'failure',
          },
        ]
      : [];
    return { workflow_runs: runs, total_count: runs.length };
  };
  assert.throws(() => interlock({ ...event, RECOVER_RUN: '9' }, history));
  interlock(event, history);
  await assert.rejects(
    run('', {}, '', event.RECOVER_RUN, '999'),
    /Resolve failed/u
  );
  assert.equal(
    (await run('', {}, '', event.RECOVER_RUN, event.RECOVER_PUBLISHER)).hasWork,
    false
  );
  assert.deepEqual(state.queued, initial);
  const scheduled = {
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    MAIN_FOLLOW_DRIVER: 'enabled',
  };
  interlock(scheduled, (path) => {
    const reply = history(path);
    for (const previous of reply.workflow_runs) {
      previous.id = 12;
      previous.conclusion = 'success';
    }
    return reply;
  });
  const nextHour = () => run('', {}, '', '', '', scheduled);
  assert.equal((await nextHour()).hasWork, false);
  assert.deepEqual(state.queued, initial);
  state.queued.nextAttemptAt = Date.now() - 1;
  assert.equal((await nextHour()).hasWork, true);
  assert.equal(state.queued.sha, SHA_C);
});

test('a new migration that waits for production ends the run quietly, except in a recovery', async () => {
  const logs = [];
  const posts = [];
  const run = ({
    recovery = '',
    edited = false,
    hours = 1,
    ahead = false,
    checks = () => ({ workflow_runs: [makeRun(SHA_C)] }),
    migrated = false,
    compare = () => assert.fail('no comparison expected'),
  }) =>
    runPlanAndEnqueue({
      train: { app: 'roadmap' },
      env: {
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        RECOVER_RUN: recovery,
        GITHUB_SHA: SHA_C,
        DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.test',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test',
      },
      migrationMarker: async () => (ahead ? SHA_B : SHA_A),
      gh: ([, url]) =>
        url.includes('/compare/')
          ? compare()
          : url.includes('/jobs')
            ? { jobs: greenJobs() }
            : checks(),
      git: (args) => {
        // Only the migration check asks with the production commit first and
        // the green commit second; trainCandidates expects the live commit.
        if (args[0] === 'merge-base')
          return ahead && args[1] === SHA_B ? args[2] : args[1];
        if (args[0] === 'show') return '{}';
        if (args[0] === 'log')
          return String(Math.floor(Date.now() / 1000) - hours * 3600);
        if (args[0] !== 'diff') return SHA_C;
        if (!args.includes('--')) return 'apps/roadmap/a.ts';
        if (migrated) return '';
        return args.includes('--diff-filter=a') && !edited ? '' : 'one.sql';
      },
      fetch: async (url, init) => {
        const { hostname, pathname } = new URL(url);
        if (hostname === 'oidc.test') return Response.json({ value: 'token' });
        if (init.method === 'POST') posts.push(pathname);
        if (pathname.endsWith('/live/roadmap'))
          return Response.json({
            app: 'roadmap',
            currentSha: SHA_A,
            envStopped: false,
          });
        return Response.json({
          meta: { stopped: false },
          apps: [{ app: 'roadmap', liveSha: SHA_A }],
          readyCount: 0,
        });
      },
      log: (line) => logs.push(line),
    });

  const quiet = await run({});
  assert.deepEqual([quiet.status, quiet.hasWork], ['ok', false]);
  assert.match(logs.at(-2), /^::warning::Commit c{40} waits\. .*one\.sql/u);
  assert.match(logs.at(-1), /^::warning::Nothing released/u);
  await assert.rejects(run({ recovery: '17' }), /migration difference/u);
  await assert.rejects(run({ edited: true }), /migration difference/u);
  await assert.rejects(
    run({ hours: 25 }),
    /one\.sql \(on main for 25 h.*limit is 24 hours/u
  );

  // Production already has a migration whose commit is not green yet.
  const early = await run({ ahead: true, edited: true });
  assert.deepEqual([early.status, early.hasWork], ['ok', false]);
  assert.match(logs.at(-2), /^::warning::.*production is ahead/u);
  await assert.rejects(
    run({ ahead: true, edited: true, recovery: '17' }),
    /production is ahead/u
  );
  assert.deepEqual(posts, []);

  // An unreadable or unexpected comparison queues nothing, so it must fail.
  const comparisons = [
    () => {
      throw new Error('no answer');
    },
    () => ({ status: 'diverged' }),
  ];
  for (const compare of comparisons)
    for (const recovery of ['', '17'])
      await assert.rejects(
        run({ migrated: true, compare, recovery }),
        /Selected app roadmap was not queued/u
      );
  assert.deepEqual(posts, []);

  // Without a green commit nothing can go out, so the run must not be green.
  const failed = [makeRun(SHA_C, { conclusion: 'failure' })];
  await assert.rejects(
    run({ checks: () => ({ workflow_runs: failed }) }),
    /No green commit among the last 30/u
  );
  assert.deepEqual(
    posts.map((path) => path.split('/').at(-1)),
    ['enqueue']
  );
  // Unreadable checks are named as such.
  await assert.rejects(
    run({
      checks: () => {
        throw new Error('no answer');
      },
    }),
    /no answer/u
  );
  await assert.rejects(
    run({ checks: () => ({ message: 'x' }) }),
    /Unreadable checks of turbo-unit-tests/u
  );
  assert.equal(posts.length, 1);
});

test('reads are repeated after no answer or a server error, writes never', async () => {
  const send = async (answers, init) => {
    let calls = 0;
    const waits = [];
    const fetch = repeatingFetch(
      async () => {
        const answer = answers[calls++];
        if (answer === 'lost') throw new TypeError('no answer');
        if (answer === 'cut') return new Response('{');
        return answer === 'off'
          ? Response.json({ error: 'MAIN_FOLLOW_OFF' }, { status: 503 })
          : new Response('{}', { status: answer });
      },
      async (ms) => {
        waits.push(ms);
      }
    );
    const result = await fetch('https://deploy.test/state', init).then(
      (response) => response.status,
      (error) => error.message
    );
    return [result, calls, waits.length];
  };
  assert.deepEqual(await send([200]), [200, 1, 0]);
  assert.deepEqual(await send([503, 'lost', 200]), [200, 3, 2]);
  assert.deepEqual(await send([429, 200]), [200, 2, 1]);
  assert.deepEqual(await send(['lost', 500, 503]), [503, 3, 2]);
  assert.deepEqual(await send([503, 503, 'lost']), ['no answer', 3, 2]);
  assert.deepEqual(await send([401]), [401, 1, 0]);
  assert.deepEqual(await send(['off']), [503, 1, 0]);
  assert.deepEqual(await send(['cut', 200]), [200, 2, 1]);
  for (const answer of [503, 'lost'])
    assert.equal((await send([answer, 200], { method: 'POST' }))[1], 1);
});

test('a queued commit goes out next, and never keeps another app waiting', async () => {
  const run = ({
    queuedApp = 'roadmap',
    row = {},
    stopped = false,
    policy = { held: false },
    changed = 'apps/roadmap/a.ts',
    released = 'roadmap',
    onEnqueue = () => {},
    recover,
    app = recover ? 'roadmap' : '',
    resolved,
    limit = null,
    newer = false,
    logs = [],
  }) => {
    const queued = { sha: SHA_B, attempts: 0, infraRetries: 0 };
    const apps = ['roadmap', 'teach', 'admin'].map((app) => ({
      app,
      liveSha: SHA_A,
      ...(app === queuedApp ? { queued, ...row } : {}),
    }));
    return runPlanAndEnqueue({
      train: { app, limit },
      env: {
        GITHUB_EVENT_NAME: recover ? 'workflow_dispatch' : 'schedule',
        RECOVER_RUN: recover,
        MAIN_FOLLOW_RESOLVED: resolved,
        GITHUB_SHA: SHA_C,
        DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.test',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test',
      },
      checkHold: (name) =>
        apps.some(({ app }) => app === name)
          ? policy
          : { held: true, reason: 'not in this test' },
      migrationMarker: async () => SHA_A,
      gh: ([, url]) => {
        if (url.includes('/compare/'))
          return {
            status: 'ahead',
            ahead_by: 1,
            behind_by: 0,
            merge_base_commit: {
              sha: url.includes('/compare/' + SHA_B + '...') ? SHA_B : SHA_A,
            },
          };
        return url.includes('/jobs')
          ? { jobs: greenJobs() }
          : { workflow_runs: [makeRun(SHA_C)] };
      },
      git: (args) => {
        // With `newer` the queued commit is not part of the commit to release.
        if (args[0] === 'merge-base')
          return (newer || args[2] === SHA_A) && args[1] === SHA_B
            ? SHA_A
            : args[1];
        if (args[0] === 'show') return '{}';
        if (args.includes('--count')) return '1';
        if (args[0] !== 'diff') return SHA_C;
        return args.includes('--') ? '' : changed;
      },
      fetch: async (url, init) => {
        const { hostname, pathname } = new URL(url);
        if (hostname === 'oidc.test') return Response.json({ value: 'token' });
        if (pathname.includes('/live/'))
          return Response.json({
            app: pathname.split('/').at(-1),
            currentSha: SHA_A,
            envStopped: stopped,
          });
        if (init.method === 'POST') {
          const { items, sha } = JSON.parse(init.body);
          assert.deepEqual(
            items.map(({ app }) => app),
            [released]
          );
          const next = apps.find(({ app }) => app === released);
          next.queued = { ...queued, sha: sha ?? SHA_C };
          onEnqueue(apps);
        }
        return Response.json({
          meta: { stopped: false },
          apps,
          readyCount: 1,
        });
      },
      log: (line) => logs.push(line),
    });
  };

  assert.equal((await run({})).hasWork, true);
  // An app that cannot go keeps its queued commit and fails nothing.
  for (const cannot of [
    { policy: { held: true, reason: 'owner reads first' } },
    { stopped: true },
  ])
    assert.equal((await run(cannot)).hasWork, false);
  assert.equal((await run({ queuedApp: 'admin' })).hasWork, true);

  // A limit set after an app was queued with a newer commit keeps that app out.
  const limit = { sha: SHA_B, apps: [] };
  const logs = [];
  let later;
  const stuck = await run({
    limit,
    logs,
    changed: 'apps/teach/a.ts',
    released: 'teach',
    newer: true,
    onEnqueue: (apps) => {
      later = apps;
    },
  });
  assert.equal(stuck.hasWork, true);
  assert.equal(later.find(({ app }) => app === 'roadmap').queued.sha, SHA_B);
  assert.ok(logs.some((line) => /^::warning::roadmap waits: /u.test(line)));

  // Without a green commit before the limit the run ends quietly and says why.
  const reason = /No green commit before MAIN_FOLLOW_LIMIT .* roadmap/u;
  assert.equal((await run({ limit, logs })).hasWork, false);
  assert.match(logs.at(-1), reason);
  await assert.rejects(run({ limit, recover: '42' }), reason);

  // The next app goes on, whether the queued app is held or has nothing new.
  let after;
  const others = {
    changed: 'apps/teach/a.ts',
    released: 'teach',
    onEnqueue: (apps) => {
      after = apps;
    },
  };
  for (const [queuedApp, held] of [
    ['roadmap', true],
    ['admin', true],
    ['roadmap', false],
  ]) {
    after = undefined;
    const result = await run({ ...others, queuedApp, row: { held } });
    assert.equal(result.hasWork, true, queuedApp);
    const rows = new Map(after.map((row) => [row.app, row]));
    assert.equal(rows.get(queuedApp).queued.sha, SHA_B);
    assert.equal(rows.get('teach').queued.sha, SHA_C);
  }
  // With nothing else to release, a held app is no failure.
  assert.equal((await run({ row: { held: true } })).hasWork, false);
  assert.equal((await run({ recover: '42' })).hasWork, true);
  await assert.rejects(
    run({ recover: '42', row: { held: true } }),
    /Release the hold on roadmap/u
  );
  // The failure of a held app stops no other app. The hold and the queued
  // commit stay, with or without its acknowledgment.
  const keys = [`roadmap:${SHA_B}:failed:42`, `roadmap:${SHA_B}:retry:7:0`];
  const settle = (resolved) =>
    run({
      ...others,
      recover: '42',
      app: 'teach',
      resolved,
      row: {
        held: true,
        lastOutcome: { outcome: 'failed', sha: SHA_B, finishedAt: 42 },
        queued: {
          sha: SHA_B,
          attempts: 0,
          infraRetries: 0,
          enqueuedAt: 7,
          lastError: 'ENV_DEPLOY_FAILED',
        },
      },
    });
  for (const resolved of [undefined, keys[0], keys.join(',')]) {
    after = undefined;
    assert.equal((await settle(resolved)).hasWork, true);
    const roadmap = after.find((row) => row.app === 'roadmap');
    assert.equal(roadmap.held, true);
    assert.equal(roadmap.queued.sha, SHA_B);
  }
  // A hold set while the run is on also stops the app it had just queued.
  assert.equal(
    (
      await run({
        onEnqueue: (apps) => {
          apps[0].held = true;
        },
      })
    ).hasWork,
    false
  );
});
