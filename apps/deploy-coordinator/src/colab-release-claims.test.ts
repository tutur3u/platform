import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runOperation } from './environment-service';
import { handle, resetExhaustedForTests, type RouterEnv } from './http';
import { PROJECTS, WEB_FAMILIES } from './projects';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

// Colab and the Web OpenNext releases share the colab-production environment,
// so only the workflow file tells their tokens apart. These cases go through
// the real router with signed tokens.
const SHA = 'a'.repeat(40);
const MAIN = 'refs/heads/main';
const COLAB = 'colab-cloudflare.yaml';
const WEB = 'web-opennext.yaml';
const WEB_PROJECTS = [
  'gateway',
  ...WEB_FAMILIES.map((family) => `web-${family}`),
];

let signer: Awaited<ReturnType<typeof githubSigner>>;
let stores: Map<string, MemoryStore>;

const env = (overrides: Partial<RouterEnv> = {}): RouterEnv => ({
  enabled: true,
  ciEnabled: false,
  upskiiEnabled: true,
  audience: AUDIENCE,
  repositoryId: REPOSITORY_ID,
  operatorToken: undefined,
  keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
  now: Date.now,
  verifyMainReachability: async () => ({ ok: true }),
  call: async (name, context, operation) => {
    if (!stores.has(name)) stores.set(name, new MemoryStore());
    return runOperation(
      stores.get(name)!,
      (work) => work(),
      context,
      operation,
      Date.now(),
      () => crypto.randomUUID()
    );
  },
  ciCall: async () => {
    throw new Error('CI registry is not used by these tests');
  },
  ...overrides,
});

const workflowRef = (file: string, ref = MAIN) =>
  `tutur3u/platform/.github/workflows/${file}@${ref}`;

// The claims of a main release dispatch of `file` in colab-production.
const release = (file: string, changes: Record<string, unknown> = {}) => {
  const ref = typeof changes.ref === 'string' ? changes.ref : MAIN;
  return signer.sign({
    sha: SHA,
    ref,
    event_name: 'workflow_dispatch',
    environment: 'colab-production',
    workflow_ref: workflowRef(file, ref),
    job_workflow_ref: workflowRef(file, ref),
    ...changes,
  });
};

const post = async (
  project: string,
  path: string,
  token: string,
  body: unknown = {},
  routerEnv = env(),
  environment = 'production'
) => {
  const response = await handle(
    new Request(
      `https://coordinator.test/v1/projects/${project}/environments/${environment}${path}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    ),
    routerEnv
  );
  return { status: response.status, body: (await response.json()) as any };
};
const register = (project: string, token: string) =>
  post(project, '/deployments', token);

const refused = (message: string) => ({
  status: 403,
  body: { error: 'FORBIDDEN', message },
});

beforeAll(async () => {
  signer = await githubSigner();
});
beforeEach(() => {
  stores = new Map();
  resetExhaustedForTests();
});

describe('Colab release claims', () => {
  it('registers and grants a main release dispatch in colab-production', async () => {
    const token = await release(COLAB);
    const created = await register('colab', token);
    expect(created.status).toBe(200);
    expect(created.body.deployment).toMatchObject({
      project: 'colab',
      environment: 'production',
      sha: SHA,
      ref: MAIN,
      status: 'queued',
    });
    const claimed = await post(
      'colab',
      `/deployments/${created.body.deployment.id}/claim`,
      token,
      { workerId: 'w' }
    );
    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({
      decision: 'granted',
      grant: { targetLockId: 'colab:production:default' },
    });
  });

  it.each([
    ['a feature branch', 'BAD_REF', { ref: 'refs/heads/feature' }],
    ['a branch named like main', 'BAD_REF', { ref: 'refs/heads/main-2' }],
    ['a tag named main', 'BAD_REF', { ref: 'refs/tags/main' }],
    [
      'a release tag of another app',
      'BAD_REF',
      { ref: `refs/tags/release/tasks/${SHA.slice(0, 12)}` },
    ],
    ['a push', 'BAD_REF', { event_name: 'push' }],
    ['a schedule', 'BAD_REF', { event_name: 'schedule' }],
    ['a pull request', 'BAD_EVENT', { event_name: 'pull_request' }],
    ['a workflow run', 'BAD_EVENT', { event_name: 'workflow_run' }],
    ['no environment', 'BAD_WORKFLOW', { environment: undefined }],
    [
      'another environment',
      'BAD_WORKFLOW',
      { environment: 'tasks-production' },
    ],
    [
      'another workflow',
      'BAD_WORKFLOW',
      {
        workflow_ref: workflowRef('tasks-cloudflare.yaml'),
        job_workflow_ref: workflowRef('tasks-cloudflare.yaml'),
      },
    ],
    [
      'another workflow that calls the Colab workflow',
      'BAD_WORKFLOW',
      { workflow_ref: workflowRef('vercel-production.yaml') },
    ],
    [
      'a Colab run whose job is in another workflow',
      'BAD_WORKFLOW',
      { job_workflow_ref: workflowRef('vercel-production.yaml') },
    ],
    [
      'a workflow file from another branch',
      'BAD_WORKFLOW',
      { job_workflow_ref: workflowRef(COLAB, 'refs/heads/feature') },
    ],
    [
      'the same workflow in another repository',
      'BAD_REPOSITORY',
      { repository_id: '1' },
    ],
  ])('refuses %s', async (_, reason, changes) => {
    const response = await register('colab', await release(COLAB, changes));
    // Token checks answer 401 and catalog checks 403; both name the reason.
    expect([401, 403]).toContain(response.status);
    expect(response.body.message).toBe(reason);
    expect(stores.size).toBe(0);
  });

  it('refuses a Colab release tag, whether main-follow is off or on', async () => {
    const ref = `refs/tags/release/colab/${SHA.slice(0, 12)}`;
    const token = await release(COLAB, { ref });
    for (const mainFollowEnabled of [false, true]) {
      const response = await post(
        'colab',
        '/deployments',
        token,
        {},
        env({
          mainFollowEnabled,
          mainFollowCall: async () => ({ ok: true, value: { ok: true } }),
        })
      );
      expect(response.status).toBe(403);
      expect(response.body.error).toBe('UNCLAIMED_RELEASE_TAG');
    }
    expect(stores.size).toBe(0);
  });

  it('reports no staging or preview', async () => {
    const token = await release(COLAB);
    for (const environment of ['staging', 'preview'])
      expect(
        await post('colab', '/deployments', token, {}, env(), environment)
      ).toEqual(refused('BAD_WORKFLOW'));
    expect(stores.size).toBe(0);
  });

  it('keeps a Colab release out of every other project', async () => {
    const token = await release(COLAB);
    const others = PROJECTS.filter(({ id }) => id !== 'colab');
    expect(others.map(({ id }) => id)).toEqual(
      expect.arrayContaining(WEB_PROJECTS)
    );
    for (const { id } of others)
      expect([401, 403], id).toContain((await register(id, token)).status);
    for (const id of WEB_PROJECTS)
      expect(await register(id, token), id).toEqual(refused('BAD_WORKFLOW'));
    expect(stores.size).toBe(0);
  });

  it('keeps a Web OpenNext release out of Colab', async () => {
    const token = await release(WEB);
    expect(await register('colab', token)).toEqual(refused('BAD_WORKFLOW'));
    expect(stores.size).toBe(0);
    // The same token is a valid release of the gateway and each family.
    for (const id of WEB_PROJECTS)
      expect((await register(id, token)).status, id).toBe(200);
  });

  it('needs both workflow claims to match on either side', async () => {
    for (const [caller, reusable] of [
      [COLAB, WEB],
      [WEB, COLAB],
    ] as const) {
      const token = await release(caller, {
        job_workflow_ref: workflowRef(reusable),
      });
      for (const id of ['colab', ...WEB_PROJECTS])
        expect(await register(id, token), `${id} ${caller}`).toEqual(
          refused('BAD_WORKFLOW')
        );
    }
    expect(stores.size).toBe(0);
  });
});
