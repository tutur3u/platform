import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { runOperation } from './environment-service';
import type { MainReachabilityResult } from './github-reachability';
import { handle, resetExhaustedForTests, type RouterEnv } from './http';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

const OPERATOR = 'operator-secret-'.repeat(4);
let signer: Awaited<ReturnType<typeof githubSigner>>;
let stores: Map<string, MemoryStore>;
let calls: string[];
let enabled: boolean;
let upskiiEnabled: boolean;

const env = (): RouterEnv => ({
  enabled,
  upskiiEnabled,
  ciEnabled: false,
  audience: AUDIENCE,
  repositoryId: REPOSITORY_ID,
  operatorToken: OPERATOR,
  keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
  now: Date.now,
  call: async (name, context, operation) => {
    calls.push(`${name}:${operation.op}`);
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
});

// Test responses are read loosely; the router's shapes are asserted below.
type LooseResponse = Omit<Response, 'json'> & { json(): Promise<any> };

const request = (
  path: string,
  init: { method?: string; token?: string; actor?: string; body?: unknown } = {}
) =>
  handle(
    new Request(`https://coordinator.test${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.actor ? { 'X-Deploy-Actor': init.actor } : {}),
        'Content-Type': 'application/json',
      },
      body:
        init.body === undefined
          ? undefined
          : typeof init.body === 'string'
            ? init.body
            : JSON.stringify(init.body),
    }),
    env()
  ) as Promise<LooseResponse>;

const op = { token: OPERATOR, actor: 'user-1' };
const PROD = '/v1/projects/meet/environments/production';
const STAGING = '/v1/projects/calendar/environments/staging';

beforeAll(async () => {
  signer = await githubSigner();
});
beforeEach(() => {
  stores = new Map();
  calls = [];
  enabled = true;
  upskiiEnabled = false;
  resetExhaustedForTests();
});

describe('router', () => {
  it('serves health and hides unknown or unauthenticated routes', async () => {
    expect(await (await request('/health')).json()).toEqual({ ok: true });
    expect((await request('/health', { method: 'POST' })).status).toBe(404);
    expect((await request('/v1/projects')).status).toBe(404);
    expect(
      (await request('/v1/projects', { token: 'wrong', actor: 'u' })).status
    ).toBe(404);
    expect(
      (await request('/v1/projects/unknown/environments/production', op)).status
    ).toBe(404);
    expect(
      (await request('/v1/projects/calendar/environments/qa', op)).status
    ).toBe(404);
    const listed = await request('/v1/projects', op);
    expect(listed.headers.get('cache-control')).toBe('no-store');
    expect((await listed.json()).projects.length).toBeGreaterThan(30);
    // The catalog listing never touches a Durable Object.
    expect(calls).toEqual([]);
  });

  it('keeps deployment status on the operator route', async () => {
    const path = `${PROD}/status`;
    expect((await request(path, { token: await signer.sign() })).status).toBe(
      404
    );
    const response = await request(path, op);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ stopped: false, lanes: [] });
  });

  it('requires operator credentials for stop and CI credentials for create', async () => {
    const token = await signer.sign();
    const stopPath = `${PROD}/stop`;
    const deployPath = `${PROD}/deployments`;

    expect(
      (
        await request(stopPath, {
          ...op,
          token,
          body: { reason: 'maintenance' },
        })
      ).status
    ).toBe(404);
    expect((await request(deployPath, { ...op, body: {} })).status).toBe(401);
    expect(calls).toEqual([]);

    const stopped = await request(stopPath, {
      ...op,
      body: { reason: 'maintenance' },
    });
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toMatchObject({
      stopped: true,
      stoppedBy: op.actor,
    });
    expect(calls).toEqual(['meet:production:stop']);
  });

  it('isolates Upskii CI by flag, repository, workflow, ref, SHA and attempt', async () => {
    const path = '/v1/projects/upskii/environments/production/deployments';
    const workflow =
      'upskii/platform/.github/workflows/cloudflare-deploy.yml@refs/heads/main';
    const claims = {
      repository: 'upskii/platform',
      repository_id: '1231045458',
      ref: 'refs/heads/main',
      job_workflow_ref: workflow,
      workflow_ref: workflow,
    };
    const token = await signer.sign(claims);
    expect((await request(path, { token, body: {} })).status).toBe(503);
    expect(calls).toEqual([]);

    upskiiEnabled = true;
    for (const change of [
      { repository: 'other/platform' },
      { repository_id: REPOSITORY_ID },
      { ref: 'refs/heads/production' },
      { job_workflow_ref: 'other' },
      { workflow_ref: 'other' },
      { event_name: 'schedule' },
    ]) {
      const invalid = await signer.sign({ ...claims, ...change });
      const response = await request(path, { token: invalid, body: {} });
      expect([401, 403]).toContain(response.status);
    }
    expect(
      (await request(`${PROD}/deployments`, { token, body: {} })).status
    ).toBe(401);
    expect(
      (
        await request(path.replace('/production/', '/staging/'), {
          token,
          body: {},
        })
      ).status
    ).toBe(403);
    expect(calls).toEqual([]);

    const liveSha = 'b'.repeat(40);
    const body = {
      artifact: {
        kind: 'actions',
        id: '1001',
        digest: `sha256:${'c'.repeat(64)}`,
      },
    };
    const created = await request(path, { token, body });
    expect(created.status).toBe(200);
    const { deployment } = await created.json();
    const claim = (credential: string) =>
      request(`${path}/${deployment.id}/claim`, {
        token: credential,
        body: {
          workerId: 'upskii-test',
          proof: { liveSha, ancestors: [liveSha], coveredByLive: false },
        },
      });
    expect(
      (await claim(await signer.sign({ ...claims, run_attempt: '2' }))).status
    ).toBe(404);
    expect(
      (await claim(await signer.sign({ ...claims, sha: 'b'.repeat(40) })))
        .status
    ).toBe(404);
    const claimed = await (await claim(token)).json();
    expect(claimed.decision).toBe('granted');
    const attach = (credential: string) =>
      request(`${path}/${deployment.id}/attach`, {
        token: credential,
        body: {},
      });
    expect(
      (await attach(await signer.sign({ ...claims, run_attempt: '2' }))).status
    ).toBe(404);
    expect(await (await attach(token)).json()).toMatchObject({
      jobId: deployment.id,
      epoch: claimed.grant.epoch,
      attemptId: claimed.grant.attemptId,
    });
    await request('/v1/projects/upskii/environments/production/stop', {
      ...op,
      body: { reason: 'operator pause' },
    });
    expect((await attach(token)).status).toBe(503);
  });

  it('runs the CI lifecycle with run-bound OIDC tokens', async () => {
    const token = await signer.sign();
    expect((await request(`${PROD}/deployments`, { body: {} })).status).toBe(
      401
    );
    const created = await request(`${PROD}/deployments`, {
      token,
      body: {
        plan: {
          source: 'affected-planner',
          digest: `sha256:${'b'.repeat(64)}`,
          url: 'https://github.com/tutur3u/platform/actions/runs/1',
        },
      },
    });
    expect(created.status).toBe(200);
    const { deployment } = await created.json();
    expect(deployment).toMatchObject({
      sha: 'a'.repeat(40),
      ref: 'refs/heads/production',
      runId: 1000,
      logsUrl:
        'https://github.com/tutur3u/platform/actions/runs/1000/attempts/1',
      actor: 'github:release-bot',
    });
    const path = `${PROD}/deployments/${deployment.id}`;

    const otherRun = await signer.sign({ run_id: '2000' });
    expect(
      (
        await request(`${path}/claim`, {
          token: otherRun,
          body: { workerId: 'w' },
        })
      ).status
    ).toBe(403);

    const claim = await (
      await request(`${path}/claim`, { token, body: { workerId: 'w' } })
    ).json();
    expect(claim.decision).toBe('granted');
    const grant = {
      attemptId: claim.grant.attemptId,
      epoch: claim.grant.epoch,
    };
    expect(
      (await request(`${path}/heartbeat`, { token, body: { grant } })).status
    ).toBe(200);
    expect(
      (await request(`${path}/check`, { token, body: { grant } })).status
    ).toBe(200);
    expect(
      (await request(`${path}/check`, { token: otherRun, body: { grant } }))
        .status
    ).toBe(403);
    await request(`${PROD}/stop`, { ...op, body: { reason: 'maintenance' } });
    const stopped = await request(`${path}/check`, { token, body: { grant } });
    expect(await stopped.json()).toMatchObject({ error: 'STOPPED' });
    const done = await request(`${path}/complete`, {
      token,
      body: {
        grant,
        outcome: 'succeeded',
        url: 'https://calendar.tuturuuu.com',
        artifact: { kind: 'vercel', id: 'dpl_123' },
      },
    });
    expect(await done.json()).toMatchObject({
      status: 'succeeded',
      url: 'https://calendar.tuturuuu.com/',
      artifact: { kind: 'vercel', id: 'dpl_123', digest: null },
    });

    const snapshot = await (await request(PROD, op)).json();
    expect(snapshot.lanes[0].current.id).toBe(deployment.id);
  });

  it('rejects wrong refs, workflows, bodies and a disabled coordinator', async () => {
    const staging = await signer.sign();
    expect(
      (await request(`${STAGING}/deployments`, { token: staging, body: {} }))
        .status
    ).toBe(403);
    const token = await signer.sign();
    expect(
      (
        await request(`${PROD}/deployments`, {
          token,
          body: { sha: 'c'.repeat(40) },
        })
      ).status
    ).toBe(400);
    expect(
      (await request(`${PROD}/deployments`, { token, body: 'x'.repeat(9_000) }))
        .status
    ).toBe(400);
    expect(
      (
        await request(`${PROD}/deployments`, {
          token,
          body: { plan: { source: 'p', digest: 'md5:1' } },
        })
      ).status
    ).toBe(400);
    enabled = false;
    expect(
      (await request(`${PROD}/deployments`, { token, body: {} })).status
    ).toBe(503);
    expect(calls).toEqual([]);
  });

  it('refuses CI preview reports: no workflow reports one', async () => {
    const token = await signer.sign({
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/vercel-preview-calendar.yaml@refs/heads/main',
    });
    const path = '/v1/projects/calendar/environments/preview/deployments';
    const refused = await request(path, {
      token,
      body: { sha: 'd'.repeat(40), lane: 'feature/x' },
    });
    expect(refused.status).toBe(403);
    expect((await refused.json()).message).toBe('BAD_WORKFLOW');
  });

  it('promotes a succeeded staging deployment through the operator API', async () => {
    // Staging reports from the native staging publisher on main, never from
    // the production workflow.
    const production = await signer.sign({
      ref: 'refs/heads/main',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/meet-cloudflare.yaml@refs/heads/main',
    });
    const refused = await request(`${STAGING}/deployments`, {
      token: production,
      body: {},
    });
    expect(refused.status).toBe(403);
    expect((await refused.json()).message).toBe('BAD_WORKFLOW');
    const token = await signer.sign({
      ref: 'refs/heads/main',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/wave1-native-publish.yaml@refs/heads/main',
      workflow_ref:
        'tutur3u/platform/.github/workflows/calendar-cloudflare.yaml@refs/heads/main',
    });
    const { deployment } = await (
      await request(`${STAGING}/deployments`, { token, body: {} })
    ).json();
    const path = `${STAGING}/deployments/${deployment.id}`;
    const { grant } = await (
      await request(`${path}/claim`, { token, body: { workerId: 'w' } })
    ).json();
    await request(`${path}/complete`, {
      token,
      body: { grant, outcome: 'succeeded' },
    });
    expect((await request(`${path}/promote`, { body: {} })).status).toBe(404);
    const promoted = await (
      await request(`${path}/promote`, { ...op, body: {} })
    ).json();
    expect(promoted.deployment).toMatchObject({
      environment: 'production',
      kind: 'promotion',
      sourceDeploymentId: deployment.id,
      actor: 'user-1',
    });
    const resolved = await request(
      `/v1/projects/calendar/environments/production/deployments/${promoted.deployment.id}/resolve`,
      {
        ...op,
        body: { outcome: 'succeeded' },
      }
    );
    expect((await resolved.json()).closedBy).toBe('user-1');
  });

  it('remembers an exhausted budget instead of calling the object again', async () => {
    const token = await signer.sign();
    const { deployment } = await (
      await request(`${PROD}/deployments`, { token, body: {} })
    ).json();
    const store = stores.get('meet:production')!;
    for (let index = 0; index < LIMITS.dailyBudget; index += 1)
      store.countRequest(new Date().toISOString().slice(0, 10), Infinity, true);
    const path = `${PROD}/deployments/${deployment.id}/claim`;
    expect(
      (await request(path, { token, body: { workerId: 'w' } })).status
    ).toBe(429);
    const before = calls.length;
    expect(
      (await request(path, { token, body: { workerId: 'w' } })).status
    ).toBe(429);
    expect(calls.length).toBe(before);
    // Operators can still stop the environment.
    expect(
      (await request(`${PROD}/stop`, { ...op, body: { reason: 'loop' } }))
        .status
    ).toBe(200);
  });

  it('stops reading a body at the byte cap without trusting Content-Length', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1_024).fill(0x20);
    // An endless body with no declared length.
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
    });
    const response = (await handle(
      new Request(`https://coordinator.test${PROD}/stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${OPERATOR}`, 'X-Deploy-Actor': 'u' },
        body,
        duplex: 'half',
      } as RequestInit),
      env()
    )) as LooseResponse;
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe('Body too large');
    expect(pulled).toBeLessThan(16);
  });

  it('keeps other apps leases and readback working when DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN is absent', async () => {
    const satelliteRequest = (
      path: string,
      init: {
        method?: string;
        token?: string;
        actor?: string;
        body?: unknown;
      } = {}
    ) =>
      handle(
        new Request(`https://coordinator.test${path}`, {
          method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
          headers: {
            ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
            ...(init.actor ? { 'X-Deploy-Actor': init.actor } : {}),
            'Content-Type': 'application/json',
          },
          body:
            init.body === undefined
              ? undefined
              : typeof init.body === 'string'
                ? init.body
                : JSON.stringify(init.body),
        }),
        {
          ...env(),
          satelliteReadback: {
            account: 'a'.repeat(32),
            token: 'synthetic-read-token',
            shortenerToken: undefined,
          },
        }
      ) as Promise<LooseResponse>;

    // Storefront and rewise leases work cleanly when shortenerToken is absent.
    for (const app of ['storefront', 'rewise'] as const) {
      const token = await signer.sign({
        event_name: 'workflow_dispatch',
        ref: 'refs/heads/main',
        workflow_ref:
          'tutur3u/platform/.github/workflows/satellite-workers-production.yaml@refs/heads/main',
        job_workflow_ref:
          'tutur3u/platform/.github/workflows/satellite-workers-production.yaml@refs/heads/main',
        environment: `satellite-${app}-production`,
      });
      const base = `/v1/projects/${app}/environments/production/deployments`;
      const created = await satelliteRequest(base, { token, body: {} });
      expect(created.status).toBe(200);
      const { deployment } = await created.json();
      const claimed = await (
        await satelliteRequest(`${base}/${deployment.id}/claim`, {
          token,
          body: { workerId: 'w' },
        })
      ).json();
      expect(claimed.decision).toBe('granted');
      const grant = {
        attemptId: claimed.grant.attemptId,
        epoch: claimed.grant.epoch,
      };
      expect(
        (
          await satelliteRequest(`${base}/${deployment.id}/complete`, {
            token,
            body: { grant, outcome: 'succeeded' },
          })
        ).status
      ).toBe(200);
    }

    // Shortener lease creation works, and operator resolve fails closed when
    // DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN is absent.
    const shortenerToken = await signer.sign({
      event_name: 'workflow_dispatch',
      ref: 'refs/heads/main',
      workflow_ref:
        'tutur3u/platform/.github/workflows/satellite-workers-production.yaml@refs/heads/main',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/satellite-workers-production.yaml@refs/heads/main',
      environment: 'satellite-shortener-production',
    });
    const shortenerBase = '/v1/projects/shortener/environments/production';
    const created = await satelliteRequest(`${shortenerBase}/deployments`, {
      token: shortenerToken,
      body: {},
    });
    expect(created.status).toBe(200);
    const { deployment } = await created.json();
    const claimed = await (
      await satelliteRequest(
        `${shortenerBase}/deployments/${deployment.id}/claim`,
        {
          token: shortenerToken,
          body: { workerId: 'w' },
        }
      )
    ).json();
    expect(claimed.decision).toBe('granted');
    const store = stores.get('shortener:production')!;
    store.deployments.get(deployment.id)!.status = 'unknown';
    const resolved = await satelliteRequest(
      `${shortenerBase}/deployments/${deployment.id}/resolve`,
      {
        ...op,
        body: {
          outcome: 'succeeded',
          providerDeploymentId: '10000000-0000-4000-8000-000000000000',
        },
      }
    );
    expect(resolved.status).toBe(409);
  });

  it('enforces server-side main reachability on release-tag create and forward check', async () => {
    const sha = 'a'.repeat(40);
    const tagRef = `refs/tags/release/tools/${sha.slice(0, 12)}`;
    const token = await signer.sign({
      sha,
      ref: tagRef,
      event_name: 'workflow_dispatch',
      job_workflow_ref: `tutur3u/platform/.github/workflows/serving-worker-publish.yaml@${tagRef}`,
      workflow_ref: `tutur3u/platform/.github/workflows/serving-workers-production.yaml@${tagRef}`,
      environment: 'cloudflare-release-production',
    });
    const toolsBase = '/v1/projects/tools/environments/production';
    let reachabilityResult: MainReachabilityResult = {
      ok: false,
      reason: 'NOT_ON_MAIN',
    };
    const tagRequest = (path: string, body: unknown) =>
      handle(
        new Request(`https://coordinator.test${path}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        }),
        {
          ...env(),
          mainFollowEnabled: true,
          mainFollowCall: async () => ({
            ok: true,
            value: { ok: true, state: 'confirmed' },
          }),
          verifyMainReachability: async () => reachabilityResult,
        }
      ) as Promise<LooseResponse>;

    // Rogue / off-main tag is refused server-side on create (403).
    const denied = await tagRequest(`${toolsBase}/deployments`, {});
    expect(denied.status).toBe(403);

    // Reachable tag succeeds on create + claim, and re-checks on check(requireLatest: true).
    reachabilityResult = { ok: true };
    const created = await tagRequest(`${toolsBase}/deployments`, {});
    expect(created.status).toBe(200);
    const { deployment } = await created.json();
    const claimed = await (
      await tagRequest(`${toolsBase}/deployments/${deployment.id}/claim`, {
        workerId: 'w1',
      })
    ).json();
    expect(claimed.decision).toBe('granted');
    const checkedOk = await tagRequest(
      `${toolsBase}/deployments/${deployment.id}/check`,
      { grant: claimed.grant, requireLatest: true }
    );
    expect(checkedOk.status).toBe(200);

    // If reachability fails on re-check, forward check fails closed with 403.
    reachabilityResult = { ok: false, reason: 'NOT_REACHABLE_FROM_MAIN' };
    const checkedDenied = await tagRequest(
      `${toolsBase}/deployments/${deployment.id}/check`,
      { grant: claimed.grant, requireLatest: true }
    );
    expect(checkedDenied.status).toBe(403);
    expect(await checkedDenied.json()).toEqual({
      error: 'FORBIDDEN',
      message: 'NOT_REACHABLE_FROM_MAIN',
    });

    reachabilityResult = {
      ok: false,
      reason: 'GITHUB_API_503',
      github: {
        status: 503,
        authenticated: false,
        limit: null,
        remaining: null,
        resetAt: null,
        retryAfter: null,
      },
      retryAfterSeconds: 5,
    };
    const unavailable = await tagRequest(
      `${toolsBase}/deployments/${deployment.id}/check`,
      { grant: claimed.grant, requireLatest: true }
    );
    expect(unavailable.status).toBe(403);
    expect(await unavailable.json()).toEqual({
      error: 'FORBIDDEN',
      message: 'GITHUB_API_503',
      reachability: 'unconfirmed',
      retryAfterSeconds: 5,
    });

    // Main-branch workflow_dispatch does not trigger unauthenticated GitHub reachability calls.
    let mainReachabilityCalls = 0;
    const mainToken = await signer.sign({
      sha: 'b'.repeat(40),
      run_id: '2000',
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/serving-worker-publish.yaml@refs/heads/main',
      workflow_ref:
        'tutur3u/platform/.github/workflows/serving-workers-production.yaml@refs/heads/main',
      environment: 'cloudflare-release-production',
    });
    const mainCreated = (await handle(
      new Request(`https://coordinator.test${toolsBase}/deployments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mainToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      {
        ...env(),
        ciEnabled: false,
        verifyMainReachability: async () => {
          mainReachabilityCalls += 1;
          return { ok: false, reason: 'SHOULD_NOT_BE_CALLED' };
        },
      }
    )) as LooseResponse;
    expect(mainCreated.status).toBe(200);
    expect(mainReachabilityCalls).toBe(0);
  });
});
