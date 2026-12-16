import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkExactShaGates,
  findNewestGreenMainSha,
  matchInFlightWorkflowRun,
  REQUIRED_GATE_WORKFLOWS,
  runPlanAndEnqueue,
  runScheduleFastExit,
} from './main-follow-enqueue.mjs';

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

test('requires all three gate workflows (Test w/ coverage job, Security Checks, Type Check) on exact SHA', () => {
  assert.deepEqual(REQUIRED_GATE_WORKFLOWS, [
    'turbo-unit-tests.yaml',
    'security-checks.yaml',
    'type-check.yaml',
  ]);
  const ghAll = (args) =>
    args[1].includes('/jobs')
      ? {
          jobs: [
            {
              name: 'Run tests and collect coverage',
              status: 'completed',
              conclusion: 'success',
            },
          ],
        }
      : { workflow_runs: [makeRun(SHA_C)] };
  assert.equal(checkExactShaGates({ sha: SHA_C, gh: ghAll }).green, true);

  const ghMissing = (args) =>
    args[1].includes('security-checks.yaml')
      ? { workflow_runs: [] }
      : ghAll(args);
  assert.deepEqual(checkExactShaGates({ sha: SHA_C, gh: ghMissing }).missing, [
    'security-checks.yaml',
  ]);
});

test('M8 + S0b: selects newest main SHA with all three green and re-checks before concluding not green', async () => {
  let checks = 0;
  const gh = (args) => {
    const endpoint = args[1];
    if (endpoint.includes('/jobs')) {
      return {
        jobs: [
          {
            name: 'Run tests and collect coverage',
            status: 'completed',
            conclusion: 'success',
          },
        ],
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
    }),
    // Exact matching app tag ref!
    makeRun(SHA_C, {
      id: 502,
      event: 'workflow_dispatch',
      head_branch: `release/roadmap/${SHA_C.slice(0, 12)}`,
      created_at: '2026-12-16T08:00:10Z',
    }),
  ];
  const matched = matchInFlightWorkflowRun(runs, {
    app: 'roadmap',
    sha: SHA_C,
    dispatchedAt,
  });
  assert.equal(matched?.id, 502);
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
            jobs: [
              {
                name: 'Run tests and collect coverage',
                status: 'completed',
                conclusion: 'success',
              },
            ],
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
        jobs: [
          {
            name: 'Run tests and collect coverage',
            status: 'completed',
            conclusion: 'success',
          },
        ],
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
