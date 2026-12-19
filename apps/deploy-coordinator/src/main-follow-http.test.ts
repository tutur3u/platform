import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMainFollowOperation } from './main-follow-core';
import {
  handleMainFollow,
  resetMainFollowExhaustedForTests,
} from './main-follow-http';
import { MemoryMainFollowStore } from './main-follow-store';
import {
  MAIN_FOLLOW_DRIVER_WORKFLOW,
  MAIN_FOLLOW_OIDC_AUDIENCE,
  REPOSITORY_OWNER_ID,
  type MainFollowOperation,
} from './main-follow-types';
import type { RouterEnv } from './http';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

const OPERATOR = 'operator-secret-'.repeat(4);
const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const T0 = Date.now();

let signer: Awaited<ReturnType<typeof githubSigner>>;
let store: MemoryMainFollowStore;
let mainFollowEnabled: boolean;
let enabled: boolean;
let alarmAt: number | null;
let stoppedCascadeTargets: string[];

function makeEnv(): RouterEnv {
  return {
    enabled,
    ciEnabled: false,
    mainFollowEnabled,
    audience: AUDIENCE,
    repositoryId: REPOSITORY_ID,
    operatorToken: OPERATOR,
    keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
    now: () => T0,
    call: async (name, _context, operation) => {
      if (operation.op === 'stop') stoppedCascadeTargets.push(name);
      return {
        ok: true,
        value: { meta: { stopped: false }, current: null, lanes: [] },
      };
    },
    ciCall: async () => {
      throw new Error('unused');
    },
    mainFollowCall: async (op: MainFollowOperation) =>
      runMainFollowOperation(store, (w) => w(), op, T0),
    mainFollowSchedule: async (at: number | null) => {
      alarmAt = at;
    },
  };
}

const driverToken = (overrides: Record<string, unknown> = {}) =>
  signer.sign({
    aud: MAIN_FOLLOW_OIDC_AUDIENCE,
    repository: 'tutur3u/platform',
    repository_id: REPOSITORY_ID,
    repository_owner_id: REPOSITORY_OWNER_ID,
    ref: 'refs/heads/main',
    event_name: 'workflow_run',
    job_workflow_ref: `tutur3u/platform/.github/workflows/${MAIN_FOLLOW_DRIVER_WORKFLOW}@refs/heads/main`,
    workflow_ref: `tutur3u/platform/.github/workflows/${MAIN_FOLLOW_DRIVER_WORKFLOW}@refs/heads/main`,
    ...overrides,
  });

const req = (
  path: string,
  init: { method?: string; token?: string; actor?: string; body?: unknown } = {}
) =>
  handleMainFollow(
    new Request(`https://coordinator.test/v1/main-follow${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.actor ? { 'X-Deploy-Actor': init.actor } : {}),
        'Content-Type': 'application/json',
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
    makeEnv(),
    (path.split('?')[0] ?? '').replace(/^\//, '').split('/').filter(Boolean)
  );

beforeAll(async () => {
  signer = await githubSigner();
});

beforeEach(() => {
  store = new MemoryMainFollowStore();
  mainFollowEnabled = true;
  enabled = true;
  alarmAt = null;
  stoppedCascadeTargets = [];
  resetMainFollowExhaustedForTests();
});

describe('main-follow HTTP API (PULL model auth, kill switch, and stop fence)', () => {
  it('GH-8471: rejects two items for the same app in one enqueue (400, no write)', async () => {
    const item = {
      app: 'calendar',
      ancestry: {
        vsLive: 'none',
        vsInFlight: 'none',
        vsQueued: 'none',
        expectedLiveSha: null,
        expectedInFlightSha: null,
        expectedQueuedSha: null,
      },
    };
    // Control: the same item alone is accepted and queued.
    const single = await req('/enqueue', {
      method: 'POST',
      token: await driverToken(),
      body: { sha: SHA1, items: [item] },
    });
    expect(single.status).toBe(200);
    store = new MemoryMainFollowStore();
    const res = await req('/enqueue', {
      method: 'POST',
      token: await driverToken(),
      body: { sha: SHA1, items: [item, { ...item }] },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'INVALID_INPUT' });
    expect(store.readApp('calendar') ?? null).toBeNull();
  });

  it('LOW 2 & H4: authenticates BEFORE checking kill switch so unauthenticated callers cannot probe flag or burn budget', async () => {
    mainFollowEnabled = false;
    // Unauthenticated caller gets 401, NOT 503 MAIN_FOLLOW_OFF!
    const unauth = await req('/enqueue', {
      method: 'POST',
      body: {
        sha: SHA1,
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
    });
    expect(unauth.status).toBe(401);

    // Authenticated driver gets 503 MAIN_FOLLOW_OFF.
    const authed = await req('/enqueue', {
      method: 'POST',
      token: await driverToken(),
      body: {
        sha: SHA1,
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
    });
    expect(authed.status).toBe(503);
    expect(await authed.json()).toMatchObject({ error: 'MAIN_FOLLOW_OFF' });

    // /live/:app also authenticates BEFORE kill switch and returns 503 MAIN_FOLLOW_OFF when off.
    const unauthLive = await req('/live/calendar', { method: 'GET' });
    expect(unauthLive.status).toBe(401);
    const offLive = await req('/live/calendar', {
      method: 'GET',
      token: await driverToken(),
    });
    expect(offLive.status).toBe(503);
    expect(await offLive.json()).toMatchObject({ error: 'MAIN_FOLLOW_OFF' });
  });

  it('LOW 1: binds OIDC strictly to dedicated audience, workflow_run/dispatch, refs/heads/main, main-follow-driver.yaml, repo_id and owner_id', async () => {
    // Wrong audience (default coordinator audience) -> 401
    const wrongAud = await req('/state', {
      method: 'GET',
      token: await driverToken({ aud: AUDIENCE }),
    });
    expect(wrongAud.status).toBe(401);

    // Wrong owner_id -> 403
    const wrongOwner = await req('/state', {
      method: 'GET',
      token: await driverToken({ repository_owner_id: '999999' }),
    });
    expect(wrongOwner.status).toBe(403);

    // Wrong event (pull_request or push) -> 401/403
    const wrongEvent = await req('/state', {
      method: 'GET',
      token: await driverToken({ event_name: 'push' }),
    });
    expect(wrongEvent.status).toBe(403);

    // Wrong ref -> 403
    const wrongRef = await req('/state', {
      method: 'GET',
      token: await driverToken({ ref: 'refs/heads/feature' }),
    });
    expect(wrongRef.status).toBe(403);

    // Wrong workflow -> 403
    const wrongWf = await req('/state', {
      method: 'GET',
      token: await driverToken({
        job_workflow_ref:
          'tutur3u/platform/.github/workflows/other.yaml@refs/heads/main',
      }),
    });
    expect(wrongWf.status).toBe(403);

    // Valid Job 1 token can read /state and POST /enqueue, but CANNOT /claim without environment=release-tagger!
    const job1Token = await driverToken();
    expect(
      (await req('/state', { method: 'GET', token: job1Token })).status
    ).toBe(200);
    const forbiddenClaim = await req('/claim', {
      method: 'POST',
      token: job1Token,
      body: { maxCount: 2 },
    });
    expect(forbiddenClaim.status).toBe(403);
  });

  it('H3 & M3: full PULL cycle (enqueue -> release-tagger claim -> verify-stop -> confirm -> report) and optional cascade stop', async () => {
    const job1 = await driverToken();
    const job2 = await driverToken({ environment: 'release-tagger' });

    const enq = await req('/enqueue', {
      method: 'POST',
      token: job1,
      body: {
        sha: SHA2,
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
    });
    expect(enq.status).toBe(200);
    // M2: Queued with inFlight === null arms zero DO alarms.
    expect(alarmAt).toBeNull();

    // Job 2 in release-tagger environment claims dispatch with nonce.
    const claimedRes = await req('/claim', {
      method: 'POST',
      token: job2,
      body: { maxCount: 2 },
    });
    expect(claimedRes.status).toBe(200);
    const claimed = (await claimedRes.json()) as {
      decision: string;
      claimed: Array<{
        app: string;
        sha: string;
        dispatchId: string;
        nonce: string;
        stopRevision: number;
        observedCurrentSha: string | null;
      }>;
    };
    expect(claimed.decision).toBe('claimed');
    expect(alarmAt).not.toBeNull();
    expect(claimed.claimed[0]).toMatchObject({
      app: 'calendar',
      sha: SHA2,
      observedCurrentSha: null,
    });
    expect('workflow' in claimed.claimed[0]!).toBe(false);
    expect('inputs' in claimed.claimed[0]!).toBe(false);

    // verify-stop allows before stop.
    const okVerify = await req('/verify-stop', {
      method: 'POST',
      token: job2,
      body: {
        app: 'calendar',
        dispatchId: claimed.claimed[0]!.dispatchId,
        stopRevision: claimed.claimed[0]!.stopRevision,
      },
    });
    expect(await okVerify.json()).toMatchObject({ allowed: true });

    // Confirm dispatch with runId.
    const conf = await req('/confirm', {
      method: 'POST',
      token: job2,
      body: {
        app: 'calendar',
        dispatchId: claimed.claimed[0]!.dispatchId,
        runId: 9001,
      },
    });
    expect(conf.status).toBe(200);

    // Operator stop with cascadeApps=true stops main-follow AND managed app DOs.
    const stopRes = await req('/stop', {
      method: 'POST',
      token: OPERATOR,
      actor: 'op-1',
      body: { reason: 'emergency', cascadeApps: true },
    });
    expect(stopRes.status).toBe(200);
    expect(alarmAt).toBeNull();
    expect(stoppedCascadeTargets).toContain('calendar:production');
    expect(stoppedCascadeTargets).toContain('tasks:production');
  });

  it('N10 + N3 + N2: rejects operator token on claim/verify-stop/confirm/fail (OIDC release-tagger ONLY), accepts schedule OIDC on /state with hasDueWork', async () => {
    // N10: Operator token MUST be rejected on all four tagger routes!
    for (const [path, body] of [
      ['/claim', { maxCount: 1 }],
      [
        '/verify-stop',
        {
          app: 'calendar',
          dispatchId: `calendar:${SHA1}:1:abcdef123456`,
          stopRevision: 0,
        },
      ],
      [
        '/confirm',
        {
          app: 'calendar',
          dispatchId: `calendar:${SHA1}:1:abcdef123456`,
          runId: 123,
        },
      ],
      [
        '/fail',
        {
          app: 'calendar',
          dispatchId: `calendar:${SHA1}:1:abcdef123456`,
          reason: 'TEST',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
      ],
    ] as const) {
      const res = await req(path, {
        method: 'POST',
        token: OPERATOR,
        actor: 'op-1',
        body,
      });
      expect(res.status, `${path} must reject operator token`).toBe(401);
    }

    // N3: schedule OIDC token on refs/heads/main is accepted on GET /state and reports hasDueWork=false when idle
    const scheduleToken = await driverToken({ event_name: 'schedule' });
    const idleState = await req('/state', {
      method: 'GET',
      token: scheduleToken,
    });
    expect(idleState.status).toBe(200);
    expect(await idleState.json()).toMatchObject({ hasDueWork: false });

    // After enqueueing work, GET /state reports hasDueWork=true!
    await req('/enqueue', {
      method: 'POST',
      token: await driverToken(),
      body: {
        sha: SHA1,
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
    });
    const busyState = await req('/state', {
      method: 'GET',
      token: scheduleToken,
    });
    expect(busyState.status).toBe(200);
    expect(await busyState.json()).toMatchObject({ hasDueWork: true });

    // HIGH-2: GET /state?hydrate=true reconciles blockedByEnv from <app>:production snapshot meta.stopped!
    runMainFollowOperation(
      store,
      (w) => w(),
      { op: 'notifyEnvEvent', app: 'calendar', kind: 'env_stopped' },
      T0
    );
    const hydrated = await req('/state?hydrate=true', {
      method: 'GET',
      token: await driverToken(),
    });
    expect(hydrated.status).toBe(200);
    const hydratedBody = (await hydrated.json()) as {
      apps: Array<{ app: string; blockedByEnv: boolean }>;
    };
    expect(
      hydratedBody.apps.find((a) => a.app === 'calendar')?.blockedByEnv
    ).toBe(false);
  });

  it('H2 + M1 HTTP: rejects missing expected*Sha on /enqueue, excludes snapshot-failed apps from /claim, and re-hydrates /verify-stop', async () => {
    const missingBasis = await req('/enqueue', {
      method: 'POST',
      token: await driverToken(),
      body: {
        sha: SHA1,
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
    });
    expect(missingBasis.status).toBe(400);

    // Enqueue with explicit basis SHAs succeeds
    const okEnq = await req('/enqueue', {
      method: 'POST',
      token: await driverToken(),
      body: {
        sha: SHA1,
        items: [
          {
            app: 'tasks',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
    });
    expect(okEnq.status).toBe(200);

    // When <app>:production snapshot fails transiently, POST /claim MUST exclude that app!
    const failEnv: RouterEnv = {
      ...makeEnv(),
      call: async () => ({
        ok: false,
        code: 'BUDGET_EXHAUSTED',
        message: 'snapshot failed',
      }),
    };
    const tagTok = await driverToken({ environment: 'release-tagger' });
    const claimOnErr = await handleMainFollow(
      new Request('https://coordinator.test/v1/main-follow/claim', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tagTok}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ maxCount: 1 }),
      }),
      failEnv,
      ['claim']
    );
    expect(claimOnErr.status).toBe(200);
    const claimErrBody = (await claimOnErr.json()) as { claimed: unknown[] };
    expect(claimErrBody.claimed).toHaveLength(0);

    // Claim when healthy, then verify-stop refuses if <app>:production snapshot reports stopped!
    const claimed = await req('/claim', {
      method: 'POST',
      token: tagTok,
      body: { maxCount: 1 },
    });
    const claimBody = (await claimed.json()) as {
      claimed: Array<{ dispatchId: string; stopRevision: number }>;
    };
    expect(claimBody.claimed).toHaveLength(1);
    const stoppedEnv: RouterEnv = {
      ...makeEnv(),
      call: async () => ({
        ok: true,
        value: { meta: { stopped: true }, lanes: [] },
      }),
    };
    const verifyRes = await handleMainFollow(
      new Request('https://coordinator.test/v1/main-follow/verify-stop', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tagTok}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          app: 'tasks',
          dispatchId: claimBody.claimed[0]!.dispatchId,
          stopRevision: claimBody.claimed[0]!.stopRevision,
        }),
      }),
      stoppedEnv,
      ['verify-stop']
    );
    expect(verifyRes.status).toBe(200);
    expect(await verifyRes.json()).toMatchObject({
      allowed: false,
      reason: 'ENV_STOPPED',
    });
  });
});

describe('GH-8471 POST /apps/:app/resolve-diverged (operator token only)', () => {
  const DIVERGED = 'd'.repeat(40);
  const op = (operation: MainFollowOperation) => {
    const res = runMainFollowOperation(store, (w) => w(), operation, T0);
    if (!res.ok) throw new Error(res.code);
    return res.value;
  };
  const calendar = () => store.readApp('calendar');
  function latch() {
    op({ op: 'syncLive', app: 'calendar', liveSha: SHA1 });
    op({
      op: 'enqueue',
      sha: DIVERGED,
      items: [
        {
          app: 'calendar',
          ancestry: {
            vsLive: 'diverged',
            vsInFlight: 'diverged',
            vsQueued: 'diverged',
            expectedLiveSha: SHA1,
            expectedInFlightSha: null,
            expectedQueuedSha: null,
          },
        },
      ],
    });
    expect(calendar()?.liveDiverged).toBe(true);
    expect(calendar()?.liveDivergedEpoch).toBe(1);
  }
  const goodBody = {
    expectedEpoch: 1,
    actor: 'release-owner',
    reason: 'live readback matches main',
    ackId: 'DESK-ACK-1',
  };
  const resolve = (
    init: { token?: string; actor?: string; body?: unknown } = {}
  ) =>
    req('/apps/calendar/resolve-diverged', {
      method: 'POST',
      token: init.token,
      actor: init.actor,
      body: init.body ?? goodBody,
    });

  it('refuses a missing or wrong operator token with 404 and no write', async () => {
    latch();
    const before = JSON.stringify(calendar());
    for (const token of [undefined, 'wrong-token'.repeat(4)]) {
      const res = await resolve({ token, actor: 'ops' });
      expect(res.status).toBe(404);
      expect(JSON.stringify(calendar())).toBe(before);
    }
  });

  it('refuses a malformed Authorization header with 404 and no write', async () => {
    latch();
    const before = JSON.stringify(calendar());
    for (const authorization of [
      OPERATOR,
      `Basic ${OPERATOR}`,
      `Bearer`,
      `Bearer  ${OPERATOR}`,
      `bearer ${OPERATOR}`,
      `Bearer ${OPERATOR} extra`,
    ]) {
      const res = await handleMainFollow(
        new Request(
          'https://coordinator.test/v1/main-follow/apps/calendar/resolve-diverged',
          {
            method: 'POST',
            headers: {
              Authorization: authorization,
              'X-Deploy-Actor': 'ops',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(goodBody),
          }
        ),
        makeEnv(),
        ['apps', 'calendar', 'resolve-diverged']
      );
      expect(res.status).toBe(404);
      expect(JSON.stringify(calendar())).toBe(before);
    }
  });

  it('refuses a GitHub OIDC (driver/workflow) bearer without any write', async () => {
    latch();
    const before = JSON.stringify(calendar());
    const res = await resolve({ token: await driverToken(), actor: 'ops' });
    expect(res.status).toBe(404);
    expect(JSON.stringify(calendar())).toBe(before);
  });

  it('returns 409 and writes nothing on a stale epoch', async () => {
    latch();
    const before = JSON.stringify(calendar());
    const res = await resolve({
      token: OPERATOR,
      actor: 'ops',
      body: { ...goodBody, expectedEpoch: 0 },
    });
    expect(res.status).toBe(409);
    expect(JSON.stringify(calendar())).toBe(before);
  });

  it('returns 400 and writes nothing on a missing reason, actor, epoch or bad ACK id', async () => {
    latch();
    const before = JSON.stringify(calendar());
    const { reason: _r, ...noReason } = goodBody;
    const { actor: _a, ...noActor } = goodBody;
    const { expectedEpoch: _e, ...noEpoch } = goodBody;
    const { ackId: _k, ...noAck } = goodBody;
    for (const body of [
      noReason,
      noActor,
      noEpoch,
      noAck,
      { ...goodBody, ackId: '' },
      { ...goodBody, ackId: '-starts-with-dash' },
      { ...goodBody, ackId: 'has space' },
      { ...goodBody, ackId: 'ends-with-dot.' },
      { ...goodBody, ackId: 'ends-with-colon:' },
      { ...goodBody, ackId: 'A'.repeat(129) },
      { ...goodBody, expectedEpoch: -1 },
      { ...goodBody, expectedEpoch: 1.5 },
    ]) {
      const res = await resolve({ token: OPERATOR, actor: 'ops', body });
      expect(res.status).toBe(400);
    }
    expect(JSON.stringify(calendar())).toBe(before);
  });

  it('clears once with exactly one audit record, never reschedules, and a replay is refused', async () => {
    latch();
    const ok = await resolve({ token: OPERATOR, actor: 'ops' });
    expect(ok.status).toBe(200);
    expect(alarmAt).toBeNull();
    const entry = calendar();
    expect(entry?.liveDiverged).toBe(false);
    expect(entry?.liveDivergedResolutions).toEqual([
      {
        epoch: 1,
        actor: 'release-owner',
        operator: 'ops',
        reason: 'live readback matches main',
        ackId: 'DESK-ACK-1',
        resolvedAt: T0,
      },
    ]);
    const status = await req('/status', { token: OPERATOR, actor: 'ops' });
    const body = (await status.json()) as {
      apps: Array<{ app: string; liveDivergedResolutions?: unknown[] }>;
    };
    expect(
      body.apps.find((a) => a.app === 'calendar')?.liveDivergedResolutions
    ).toHaveLength(1);

    const replay = await resolve({ token: OPERATOR, actor: 'ops' });
    expect(replay.status).toBe(409);
    expect(calendar()?.liveDivergedResolutions).toHaveLength(1);
  });
});
