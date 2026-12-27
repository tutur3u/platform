import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  attach,
  begin,
  createClient,
  LIMITS,
  qualifiedAncestry,
} from './deploy-coordinator-client.mjs';
import {
  checkForwardLease,
  leaseDeadline,
} from './deploy-coordinator-grant-policy.mjs';

const candidateSha = 'a'.repeat(40);
const liveSha = 'b'.repeat(40);
const queuedA = 'c'.repeat(40);
const queuedB = 'd'.repeat(40);
const queuedC = 'e'.repeat(40);
const ID = '11111111-1111-4111-8111-111111111111';
const BASE_ENV = {
  DEPLOY_COORDINATOR_MODE: 'enforce',
  DEPLOY_COORDINATOR_ORIGIN: 'https://coordinator.test',
  DC_PROJECT: 'calendar',
  DC_ENVIRONMENT: 'production',
  DC_MAX_WAIT_MINUTES: '2',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://tokens.test/request',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
  GITHUB_RUN_ID: '42',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_JOB: 'deploy',
};

function makeGit(overrides = {}) {
  return (args) => {
    if (args[1] === 'HEAD')
      return { status: 0, stdout: overrides.head ?? candidateSha };
    if (args[1] === '--is-shallow-repository')
      return { status: 0, stdout: overrides.shallow ?? 'false' };
    if (args[0] === 'merge-base') {
      const key = `${args[2]}->${args[3]}`;
      if (key in (overrides.mergeBase ?? {}))
        return { status: overrides.mergeBase[key] };
      if (args[2] === candidateSha && args[3] === 'origin/main')
        return { status: 0 };
      if (args[2] === candidateSha && args[3] === liveSha) return { status: 1 };
      if (args[2] === liveSha && args[3] === candidateSha) return { status: 0 };
      return { status: 0 };
    }
    return { status: 128 };
  };
}

describe('qualifiedAncestry rejection and deterministic ordering matrix', () => {
  const invalidCases = [
    [
      'bad candidateSha',
      { candidateSha: 'not-a-sha' },
      {},
      /INVALID_QUALIFICATION_ANCHORS/,
    ],
    ['bad liveSha', { liveSha: 'short' }, {}, /INVALID_QUALIFICATION_ANCHORS/],
    [
      'too many queuedShas (>20)',
      {
        queuedShas: Array.from({ length: 21 }, (_, index) =>
          index.toString(16).padStart(40, '0')
        ),
      },
      {},
      /INVALID_QUALIFICATION_ANCHORS/,
    ],
    [
      'malformed queued SHA',
      { queuedShas: [queuedA, 'zz'] },
      {},
      /INVALID_QUALIFICATION_ANCHORS/,
    ],
    [
      'recordedSha mismatch',
      { recordedSha: queuedA },
      {},
      /LIVE_SHA_NEEDS_RECONCILIATION/,
    ],
    [
      'HEAD does not match candidateSha',
      {},
      { head: queuedA },
      /QUALIFICATION_REQUIRES_EXACT_FULL_CHECKOUT/,
    ],
    [
      'shallow checkout',
      {},
      { shallow: 'true' },
      /QUALIFICATION_REQUIRES_EXACT_FULL_CHECKOUT/,
    ],
    [
      'candidate off origin/main',
      {},
      { mergeBase: { [`${candidateSha}->origin/main`]: 1 } },
      /QUALIFIED_CANDIDATE_OFF_MAIN/,
    ],
    [
      'candidate diverged from liveSha',
      {},
      { mergeBase: { [`${liveSha}->${candidateSha}`]: 1 } },
      /QUALIFIED_CANDIDATE_DIVERGED/,
    ],
    [
      'git ancestry lookup error',
      {},
      { mergeBase: { [`${candidateSha}->origin/main`]: 128 } },
      /QUALIFICATION_ANCESTRY_UNAVAILABLE/,
    ],
  ];

  for (const [
    label,
    inputOverrides,
    gitOverrides,
    expectedError,
  ] of invalidCases) {
    test(`rejects ${label}`, () => {
      assert.throws(
        () =>
          qualifiedAncestry(
            {
              candidateSha,
              liveSha,
              recordedSha: liveSha,
              queuedShas: [queuedA],
              ...inputOverrides,
            },
            makeGit(gitOverrides)
          ),
        expectedError
      );
    });
  }

  test('deduplicates queued SHAs and preserves deterministic ancestor order', () => {
    const proof = qualifiedAncestry(
      {
        candidateSha,
        liveSha,
        recordedSha: liveSha,
        queuedShas: [liveSha, queuedA, queuedB, queuedA, queuedC],
      },
      makeGit({
        mergeBase: {
          [`${queuedA}->${candidateSha}`]: 0,
          [`${queuedB}->${candidateSha}`]: 1,
          [`${queuedC}->${candidateSha}`]: 0,
        },
      })
    );
    assert.deepEqual(proof, {
      liveSha,
      ancestors: [liveSha, queuedA, queuedC],
      coveredByLive: false,
    });
  });
});

describe('coordinator client bounded retry matrix', () => {
  const retryCases = [
    [
      'Calendar registration reset retries and refuses publication',
      0,
      { error: 'Error: ECONNRESET' },
      LIMITS.attempts,
      [1_000, 2_000],
    ],
    [
      'HTTP 500 retries to exact attempt cap',
      500,
      { error: 'INTERNAL' },
      LIMITS.attempts,
      [1_000, 2_000],
    ],
    [
      'HTTP 502 retries to exact attempt cap',
      502,
      { error: 'BAD_GATEWAY' },
      LIMITS.attempts,
      [1_000, 2_000],
    ],
    [
      'HTTP 503 transient retries to exact attempt cap',
      503,
      { error: 'COORDINATOR_OFF' },
      LIMITS.attempts,
      [1_000, 2_000],
    ],
    [
      'HTTP 504 retries to exact attempt cap',
      504,
      { error: 'TIMEOUT' },
      LIMITS.attempts,
      [1_000, 2_000],
    ],
    ['HTTP 503 STOPPED never retries', 503, { error: 'STOPPED' }, 1, []],
    ['HTTP 400 never retries', 400, { error: 'INVALID_INPUT' }, 1, []],
    ['HTTP 401 never retries', 401, { error: 'UNAUTHORIZED' }, 1, []],
    ['HTTP 403 never retries', 403, { error: 'FORBIDDEN' }, 1, []],
    ['HTTP 404 never retries', 404, { error: 'NOT_FOUND' }, 1, []],
    ['HTTP 409 never retries', 409, { error: 'CONFLICT' }, 1, []],
    ['HTTP 429 never retries', 429, { error: 'BUDGET_EXHAUSTED' }, 1, []],
  ];

  for (const [
    label,
    status,
    body,
    expectedCalls,
    expectedSleeps,
  ] of retryCases) {
    test(label, async () => {
      const slept = [];
      let coordinatorCalls = 0;
      const client = createClient({
        env: BASE_ENV,
        fetch: async (url) => {
          if (url.startsWith('https://tokens.test/'))
            return new Response(JSON.stringify({ value: 'oidc-token' }));
          coordinatorCalls += 1;
          if (status === 0) throw new Error('ECONNRESET');
          return new Response(JSON.stringify(body), { status });
        },
        sleep: async (ms) => slept.push(ms),
        log: () => {},
      });

      await assert.rejects(
        begin(client, {
          now: () => 0,
          sleep: async (ms) => slept.push(ms),
          writeState: () => {},
          startHeartbeat: async () => {},
        }),
        new RegExp(`registration failed \\(${status} ${body.error}\\)`)
      );
      assert.equal(coordinatorCalls, expectedCalls);
      assert.deepEqual(slept, expectedSleeps);
    });
  }

  test('attach does not retry 503 STOPPED and fails closed', async () => {
    const slept = [];
    let attachCalls = 0;
    const client = createClient({
      env: {
        ...BASE_ENV,
        DC_PROJECT: 'upskii',
        DC_DEPLOYMENT_ID: ID,
      },
      fetch: async (url) => {
        if (url.startsWith('https://tokens.test/'))
          return new Response(JSON.stringify({ value: 'oidc-token' }));
        attachCalls += 1;
        return new Response(JSON.stringify({ error: 'STOPPED' }), {
          status: 503,
        });
      },
      sleep: async (ms) => slept.push(ms),
      log: () => {},
    });

    await assert.rejects(
      attach(client, {
        now: () => 0,
        writeState: () => {},
        startHeartbeat: async () => {},
      }),
      /STOPPED/
    );
    assert.equal(attachCalls, 1);
    assert.deepEqual(slept, []);
  });
});

describe('release tag lease checks', () => {
  const denied = {
    ok: false,
    status: 403,
    body: {
      error: 'FORBIDDEN',
      message: 'GITHUB_API_503',
      reachability: 'unconfirmed',
      retryAfterSeconds: 5,
    },
  };

  async function check(replies, options = {}) {
    let calls = 0;
    let elapsed = 0;
    const logs = [];
    const response = await checkForwardLease({
      send: async () => replies[calls++] ?? denied,
      now: () => elapsed,
      deadline: 600_000,
      sleep: async (ms) => {
        elapsed += ms;
      },
      log: (line) => logs.push(line),
      fenced: () => false,
      ...options,
    });
    return { calls, elapsed, response, logs };
  }

  test('requires a successful response even after a temporary refusal', async () => {
    const success = { ok: true, status: 200 };
    const result = await check([denied, denied, success]);
    assert.equal(result.calls, 3);
    assert.equal(result.elapsed, 10_000);
    assert.equal(result.response, success);
    assert.match(result.logs[0], /FORBIDDEN \(GITHUB_API_503\)/u);
    const exhausted = await check([]);
    assert.equal(exhausted.calls, 3);
    assert.equal(exhausted.response, denied);
  });

  test('does not retry definitive refusals, ambiguous replies or long waits', async () => {
    for (const body of [
      { error: 'FORBIDDEN', message: 'NOT_REACHABLE_FROM_MAIN' },
      { ...denied.body, error: 'STOPPED' },
      ...['401', '404', 'REDIRECT', 'MALFORMED'].map((code) => ({
        ...denied.body,
        message: 'GITHUB_API_' + code,
      })),
      { ...denied.body, retryAfterSeconds: 60 },
      { ...denied.body, retryAfterSeconds: undefined },
      { ...denied.body, reachability: undefined },
      null,
    ]) {
      const refusal = { ...denied, body };
      const result = await check([refusal]);
      assert.equal(result.calls, 1);
      assert.equal(result.response, refusal);
    }
  });

  test('returns a refusal that fences the attempt while it is in flight', async () => {
    let fenced = false;
    const stopped = { ok: false, status: 503, body: { error: 'STOPPED' } };
    const during = (response) =>
      checkForwardLease({
        send: async () => {
          fenced = true;
          return response;
        },
        deadline: 60_000,
        now: () => 0,
        fenced: () => fenced,
        sleep: async () => assert.fail('a refusal is not retried'),
        log: () => {},
      });
    assert.equal(await during(stopped), stopped);
    fenced = false;
    await assert.rejects(during({ ok: true }), /fenced or expired/u);
  });

  test('respects the lease, recovery mode and fences raised during sleep', async () => {
    assert.equal((await check([], { deadline: 5000 })).elapsed, 0);
    for (const deadline of [0, Number.NaN]) {
      await assert.rejects(check([], { deadline }), /fenced or expired/u);
    }
    let fenced = false;
    const result = await check([], {
      fenced: () => fenced,
      sleep: async () => {
        fenced = true;
      },
    });
    assert.equal(result.calls, 1);
    assert.equal(result.response, denied);
  });

  test('does not print arbitrary response fields', async () => {
    const body = { error: 'PRIVATE_VALUE', message: 'token\n::warning::' };
    const result = await check([{ ...denied, body }]);
    assert.deepEqual(result.logs, [
      'Deploy coordinator check: UNKNOWN (UNKNOWN)',
    ]);
  });
});

describe('forward lease transport', () => {
  const body = {
    requireLatest: true,
    satelliteWrite: { requestId: ID },
  };
  const denial = {
    error: 'FORBIDDEN',
    message: 'GITHUB_API_503',
    reachability: 'unconfirmed',
    retryAfterSeconds: 5,
  };

  function fixture(reply, tokenDelay = 0) {
    let elapsed = 0;
    let posts = 0;
    const client = createClient({
      env: BASE_ENV,
      sleep: async (ms) => {
        elapsed += ms;
      },
      fetch: async (_, init) => {
        if (init.method === 'GET') {
          elapsed += tokenDelay;
          return Response.json({ value: 'fixture' });
        }
        assert.deepEqual(JSON.parse(init.body), body);
        posts++;
        return reply(posts, (delay) => {
          elapsed += delay;
        });
      },
    });
    return {
      posts: () => posts,
      check: () =>
        client.forwardCheck('/deployments/' + ID + '/check', body, {
          deadline: 60_000,
          now: () => elapsed,
          fenced: () => false,
          log: () => {},
        }),
    };
  }

  test('does not replay a reset, a server failure or a broken denial stream', async () => {
    for (const reply of [
      () => {
        throw new Error('reset');
      },
      () => Response.json(denial, { status: 503 }),
      () => ({
        ok: false,
        status: 403,
        body: (async function* broken() {
          yield new TextEncoder().encode(JSON.stringify(denial));
          throw new Error('incomplete');
        })(),
      }),
    ]) {
      const run = fixture(reply);
      assert.equal((await run.check()).ok, false);
      assert.equal(run.posts(), 1);
    }
  });

  test('allows only a complete transient denial to repeat the same check', async () => {
    const run = fixture((count) =>
      count === 1
        ? Response.json(denial, { status: 403 })
        : Response.json({ confirmed: true })
    );
    assert.equal((await run.check()).ok, true);
    assert.equal(run.posts(), 2);
  });

  test('bounds both token retrieval and the response by one deadline', async () => {
    const slowToken = fixture(() => Response.json({}), 26_000);
    await assert.rejects(slowToken.check(), /deadline/u);
    assert.equal(slowToken.posts(), 0);
    const slowReply = fixture((count, advance) => {
      if (count === 1) return Response.json(denial, { status: 403 });
      advance(21_000);
      return Response.json({ confirmed: true });
    });
    await assert.rejects(slowReply.check(), /fenced or expired/u);
    assert.equal(slowReply.posts(), 2);
  });
});

test('only a matching heartbeat extends forward checks beyond the initial lease', async () => {
  const minute = 60_000;
  const grant = {
    attemptId: 'one',
    epoch: 42,
    jobId: ID,
    workerId: 'worker',
    targetLockId: 'calendar:production:default',
    leaseDeadline: new Date(10 * minute).toISOString(),
  };
  const state = { deploymentId: ID, grant };
  const renewal = {
    ...grant,
    leaseDeadline: new Date(18 * minute).toISOString(),
  };
  const check = (latest) =>
    checkForwardLease({
      send: async () => ({ ok: true }),
      deadline: leaseDeadline(state, latest),
      now: () => 11 * minute,
      fenced: () => false,
    });
  assert.equal((await check(renewal)).ok, true);
  for (const bad of [
    null,
    { ...renewal, epoch: 43 },
    { ...renewal, attemptId: 'two' },
    { ...renewal, jobId: 'different' },
    { ...renewal, workerId: 'different' },
    { ...renewal, targetLockId: 'different' },
  ]) {
    await assert.rejects(check(bad), /fenced or expired/u);
  }
});
