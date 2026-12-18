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
import { resetReachabilityCacheForTests } from './github-reachability';
import { handle, type RouterEnv } from './http';
import { ANCESTRY_TOKEN_HEADER } from './release-admission-guards';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

const SHA = 'c'.repeat(40);
const TAG_REF = `refs/tags/release/tools/${SHA.slice(0, 12)}`;
const JOB_TOKEN = `ghs_${'y'.repeat(36)}`;
const GITHUB = 'https://api.github.com/repos/tutur3u/platform/';
const REF_URL = `${GITHUB}git/ref/tags/release/tools/${SHA.slice(0, 12)}`;
const COMPARE_URL = `${GITHUB}compare/${SHA}...heads/main?per_page=1&page=2`;
const BASE = '/v1/projects/tools/environments/production';

const tagRef = () =>
  Response.json({ ref: TAG_REF, object: { type: 'commit', sha: SHA } });
const onMain = () =>
  Response.json({
    status: 'identical',
    ahead_by: 0,
    behind_by: 0,
    total_commits: 0,
    base_commit: { sha: SHA },
    merge_base_commit: { sha: SHA },
  });

// A release tag dispatched from a read-only job: the coordinator checks that
// the tag's commit is on main, with the job's own token when it is sent.
describe('release-tag reachability with the job token', () => {
  let signer: Awaited<ReturnType<typeof githubSigner>>;
  let github: { url: string; authorization: string | null }[];
  let answers: (() => Response)[];
  let store: MemoryStore;
  let operations: unknown[];
  const logged: unknown[] = [];

  beforeAll(async () => {
    signer = await githubSigner();
  });
  beforeEach(() => {
    resetReachabilityCacheForTests();
    github = [];
    answers = [tagRef, onMain];
    store = new MemoryStore();
    operations = [];
    logged.length = 0;
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      github.push({
        url: String(input),
        authorization: new Headers(init?.headers).get('authorization'),
      });
      const next = answers.shift();
      if (!next) throw new Error(`unexpected GitHub call ${String(input)}`);
      return next();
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
    mainFollowEnabled: true,
    mainFollowCall: async () => ({
      ok: true,
      value: { ok: true, state: 'confirmed' },
    }),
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
    token: string | null = JOB_TOKEN
  ) {
    const oidc = await signer.sign({
      sha: SHA,
      ref: TAG_REF,
      event_name: 'workflow_dispatch',
      job_workflow_ref: `tutur3u/platform/.github/workflows/serving-worker-publish.yaml@${TAG_REF}`,
      workflow_ref: `tutur3u/platform/.github/workflows/serving-workers-production.yaml@${TAG_REF}`,
      environment: 'cloudflare-release-production',
    });
    const response = await handle(
      new Request(`https://deploy.tuturuuu.com${BASE}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oidc}`,
          'Content-Type': 'application/json',
          ...(token !== null && { [ANCESTRY_TOKEN_HEADER]: token }),
        },
        body: JSON.stringify(body),
      }),
      env()
    );
    return {
      status: response.status,
      headers: [...response.headers],
      body: (await response.json()) as Record<string, any>,
    };
  }

  const keptNowhere = (...values: unknown[]) => {
    for (const value of [...values, operations, store, logged])
      expect(
        JSON.stringify(value, (_key, item) =>
          item instanceof Map ? [...item] : item
        )
      ).not.toContain(JOB_TOKEN);
  };

  it('reads the fixed GitHub addresses with the job token on registration and keeps it nowhere', async () => {
    const created = await post('/deployments', {});
    expect(created.status).toBe(200);
    const call = (url: string) => ({
      url,
      authorization: `Bearer ${JOB_TOKEN}`,
    });
    expect(github).toEqual([call(REF_URL), call(COMPARE_URL)]);
    keptNowhere(created);
  });

  it('uses the job token on a forward check that asks for the latest', async () => {
    const created = await post('/deployments', {}, null);
    const claimed = await post(
      `/deployments/${created.body.deployment.id}/claim`,
      { workerId: 'w1' },
      null
    );
    expect(claimed.body.decision).toBe('granted');
    resetReachabilityCacheForTests();
    github = [];
    answers = [tagRef, onMain];
    const checked = await post(
      `/deployments/${created.body.deployment.id}/check`,
      { grant: claimed.body.grant, requireLatest: true }
    );
    expect(checked.status).toBe(200);
    expect(github.map(({ authorization }) => authorization)).toEqual([
      `Bearer ${JOB_TOKEN}`,
      `Bearer ${JOB_TOKEN}`,
    ]);
    keptNowhere(checked);
  });

  it('still asks anonymously for a client that sends no token', async () => {
    const created = await post('/deployments', {}, null);
    expect(created.status).toBe(200);
    expect(github.map(({ authorization }) => authorization)).toEqual([
      null,
      null,
    ]);
  });

  it('refuses a rate-limited answer without an anonymous retry or the token in the refusal', async () => {
    answers = [
      () =>
        new Response('{"message":"API rate limit exceeded"}', {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
    ];
    const refused = await post('/deployments', {});
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      error: 'FORBIDDEN',
      message: 'GITHUB_API_429',
    });
    expect(github).toEqual([
      { url: REF_URL, authorization: `Bearer ${JOB_TOKEN}` },
    ]);
    expect(operations).toEqual([]);
    keptNowhere(refused);
  });

  it('fails closed when GitHub rejects the token, without falling back to an anonymous read', async () => {
    answers = [
      () => new Response('{"message":"Bad credentials"}', { status: 401 }),
    ];
    const refused = await post('/deployments', {});
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe('GITHUB_API_401');
    expect(github).toHaveLength(1);
    expect(github[0]?.authorization).toBe(`Bearer ${JOB_TOKEN}`);
    expect(operations).toEqual([]);
    keptNowhere(refused);
  });

  it('rejects a malformed token before asking GitHub and without echoing it', async () => {
    const malformed = `${JOB_TOKEN} injected`;
    const refused = await post('/deployments', {}, malformed);
    expect(refused.status).toBe(400);
    expect(github).toEqual([]);
    expect(operations).toEqual([]);
    expect(JSON.stringify(refused)).not.toContain(malformed);
    expect(JSON.stringify(refused)).not.toContain(JOB_TOKEN);
  });
});
