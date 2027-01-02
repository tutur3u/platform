import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { runOperation } from './environment-service';
import {
  resetReachabilityCacheForTests,
  verifyCommitDescendsFrom,
} from './github-reachability';
import { handle, type RouterEnv } from './http';
import { ANCESTRY_TOKEN_HEADER } from './release-admission-guards';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

const LIVE = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const JOB_TOKEN = `ghs_${'x'.repeat(36)}`;
const COMPARE = `https://api.github.com/repos/tutur3u/platform/compare/${LIVE}...${NEXT}?per_page=1&page=2`;
const NOW = Date.parse('2026-12-17T08:00:00.000Z');

const compare = (status: string) =>
  Response.json({
    status,
    ahead_by: status === 'ahead' ? 2 : 0,
    behind_by: status === 'ahead' ? 0 : 2,
    total_commits: status === 'ahead' ? 2 : 0,
    base_commit: { sha: LIVE },
    merge_base_commit: { sha: status === 'ahead' ? LIVE : NEXT },
  });
const limited = (headers: Record<string, string>, status = 403) =>
  new Response('{"message":"API rate limit exceeded"}', { status, headers });

const WORKFLOWS: Record<string, [string, string]> = {
  apps: ['wave1-native-production.yaml', 'wave1-apps-production'],
  tasks: ['tasks-cloudflare.yaml', 'tasks-production'],
  mastermind: ['mastermind-cloudflare.yaml', 'mastermind-production'],
};

describe('authenticated release ancestry', () => {
  let signer: Awaited<ReturnType<typeof githubSigner>>;
  let github: { url: string; authorization: string | null }[];
  let answer: () => Response;
  let operations: unknown[];
  let store: MemoryStore;
  const logged: unknown[] = [];

  beforeAll(async () => {
    signer = await githubSigner();
  });
  beforeEach(() => {
    resetReachabilityCacheForTests();
    github = [];
    operations = [];
    logged.length = 0;
    store = new MemoryStore();
    answer = () => compare('ahead');
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      github.push({
        url: String(input),
        authorization: new Headers(init?.headers).get('authorization'),
      });
      return answer();
    });
    for (const level of ['log', 'info', 'warn', 'error'] as const)
      vi.spyOn(console, level).mockImplementation((...args) => {
        logged.push(args);
      });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const env = (): RouterEnv => ({
    enabled: true,
    ciEnabled: false,
    audience: AUDIENCE,
    repositoryId: REPOSITORY_ID,
    operatorToken: undefined,
    keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
    now: () => Date.now(),
    call: async (_name, context, operation) => {
      operations.push({ context, operation });
      return runOperation(
        store,
        (work) => work(),
        context,
        operation,
        Date.now(),
        () => crypto.randomUUID()
      );
    },
    ciCall: async () => {
      throw new Error('unused');
    },
  });

  async function post(
    path: string,
    body: Record<string, unknown>,
    token: string | null = JOB_TOKEN,
    project = 'apps',
    sha = NEXT
  ) {
    const [workflow, environment] = WORKFLOWS[project]!;
    const ref = `tutur3u/platform/.github/workflows/${workflow}@refs/heads/main`;
    const oidc = await signer.sign({
      aud: AUDIENCE,
      repository_id: REPOSITORY_ID,
      repository: 'tutur3u/platform',
      event_name: 'workflow_dispatch',
      ref: 'refs/heads/main',
      sha,
      run_id: sha === LIVE ? '1' : '2',
      run_attempt: '1',
      actor: 'bot',
      environment,
      workflow_ref: ref,
      job_workflow_ref: ref,
    });
    const response = await handle(
      new Request(
        `https://deploy.tuturuuu.com/v1/projects/${project}/environments/production${path}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${oidc}`,
            'Content-Type': 'application/json',
            ...(token !== null && { [ANCESTRY_TOKEN_HEADER]: token }),
          },
          body: JSON.stringify(body),
        }
      ),
      env()
    );
    return {
      status: response.status,
      headers: [...response.headers],
      body: (await response.json()) as Record<string, any>,
    };
  }

  const forward = {
    observedCurrentSha: LIVE,
    ancestryProof: { baseSha: LIVE, headSha: NEXT, status: 'ahead' },
  };

  async function seedLive() {
    const created = await post(
      '/deployments',
      { observedCurrentSha: null },
      null,
      'apps',
      LIVE
    );
    const id = created.body.deployment.id as string;
    const claimed = await post(
      `/deployments/${id}/claim`,
      { workerId: 'w1', observedCurrentSha: null },
      null,
      'apps',
      LIVE
    );
    const { attemptId, epoch } = claimed.body.grant;
    const done = await post(
      `/deployments/${id}/complete`,
      { grant: { attemptId, epoch }, outcome: 'succeeded' },
      null,
      'apps',
      LIVE
    );
    expect(done.status).toBe(200);
    operations = [];
  }

  it('reads one fixed GitHub address with the job token on create and claim and keeps the token nowhere', async () => {
    await seedLive();
    expect(github).toEqual([]);
    const created = await post('/deployments', forward);
    expect(created.status).toBe(200);
    resetReachabilityCacheForTests();
    const claimed = await post(
      `/deployments/${created.body.deployment.id}/claim`,
      { workerId: 'w2', ...forward }
    );
    expect(claimed.body.decision).toBe('granted');
    const call = { url: COMPARE, authorization: `Bearer ${JOB_TOKEN}` };
    expect(github).toEqual([call, call]);
    for (const value of [operations, store, created, claimed, logged])
      expect(
        JSON.stringify(value, (_key, item) =>
          item instanceof Map ? [...item] : item
        )
      ).not.toContain(JOB_TOKEN);
  });

  it('asks with the job token of every project and anonymously for an older client', async () => {
    for (const [project, token] of [
      ['apps', null],
      ['tasks', JOB_TOKEN],
      ['mastermind', JOB_TOKEN],
    ] as const) {
      resetReachabilityCacheForTests();
      store = new MemoryStore();
      github = [];
      await post('/deployments', forward, token, project);
      expect(github, project).toEqual([
        { url: COMPARE, authorization: token && `Bearer ${token}` },
      ]);
    }
  });

  it('refuses a rate-limited check, reports GitHub limits and never returns or logs the token', async () => {
    await seedLive();
    answer = () =>
      limited({
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 120),
      });
    const refused = await post('/deployments', forward);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      error: 'NOT_DESCENDANT',
      message: 'GITHUB_API_403',
      ancestry: 'unconfirmed',
      github: { status: 403, authenticated: true, limit: 60, remaining: 0 },
    });
    expect(refused.body.retryAfterSeconds).toBeGreaterThan(115);
    expect(refused.body.retryAfterSeconds).toBeLessThanOrEqual(122);
    expect(operations).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(JSON.stringify([refused, logged])).not.toContain(JOB_TOKEN);

    // The refusal is not remembered: a later confirmed answer is accepted.
    answer = () => compare('ahead');
    expect((await post('/deployments', forward)).status).toBe(200);
  });

  it('keeps a real non-descendant a separate refusal without a retry hint', async () => {
    await seedLive();
    answer = () => compare('behind');
    const refused = await post('/deployments', forward);
    expect(refused).toMatchObject({
      status: 403,
      body: { error: 'NOT_DESCENDANT', message: 'NOT_DESCENDANT' },
    });
    expect(refused.body).not.toHaveProperty('retryAfterSeconds');
    expect(refused.body).not.toHaveProperty('ancestry');
    expect(operations).toEqual([]);
  });

  it('refuses a token GitHub rejects without falling back to an anonymous read', async () => {
    await seedLive();
    answer = () => limited({}, 401);
    const refused = await post('/deployments', forward);
    expect(refused).toMatchObject({
      status: 403,
      body: { ancestry: 'unconfirmed', message: 'GITHUB_API_401' },
    });
    expect(refused.body).not.toHaveProperty('retryAfterSeconds');
    expect(github).toHaveLength(1);
  });

  it('rejects a malformed token before asking GitHub and without echoing it', async () => {
    const refused = await post('/deployments', forward, 'not a token');
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused)).not.toContain('not a token');
    expect(github).toEqual([]);
  });

  it('never sends the token for an unauthenticated caller', async () => {
    const response = await handle(
      new Request(
        'https://deploy.tuturuuu.com/v1/projects/apps/environments/production/deployments',
        {
          method: 'POST',
          headers: { [ANCESTRY_TOKEN_HEADER]: JOB_TOKEN },
          body: JSON.stringify(forward),
        }
      ),
      env()
    );
    expect(response.status).toBe(401);
    expect(github).toEqual([]);
  });

  it.each([
    ['retry-after alone is honored', 403, { 'retry-after': '7' }, 7],
    [
      'an exhausted limit outlasts an earlier retry-after',
      403,
      {
        'retry-after': '7',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(NOW / 1000 + 1200),
      },
      1201,
    ],
    [
      'a later retry-after outlasts the reset',
      403,
      {
        'retry-after': '90',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(NOW / 1000 + 30),
      },
      90,
    ],
    [
      'an exhausted limit waits for its reset',
      429,
      {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(NOW / 1000 + 30),
      },
      31,
    ],
    [
      'a reset in the past still waits a second',
      403,
      {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(NOW / 1000 - 30),
      },
      1,
    ],
    ['an unexplained refusal waits a minute', 403, {}, 60],
    ['a malformed header is ignored', 403, { 'retry-after': '-5' }, 60],
    ['a far reset is capped', 403, { 'retry-after': '999999' }, 3600],
    ['a GitHub outage is brief', 502, {}, 5],
    ['a missing commit does not improve', 404, {}, undefined],
  ])('%s', async (_name, status, headers, expected) => {
    const checked = await verifyCommitDescendsFrom({
      baseSha: LIVE,
      headSha: NEXT,
      now: () => NOW,
      fetcher: async () => limited(headers as Record<string, string>, status),
    });
    expect(checked).toMatchObject({
      ok: false,
      reason: `GITHUB_API_${status}`,
      github: { status, authenticated: false },
    });
    expect((checked as { retryAfterSeconds?: number }).retryAfterSeconds).toBe(
      expected
    );
  });
});
