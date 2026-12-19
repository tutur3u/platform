// GH-8471: the operator-only resolve-diverged route, split out of
// main-follow-http.test.ts (source-size ceiling) with the same harness.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMainFollowOperation } from './main-follow-core';
import {
  handleMainFollow,
  resetMainFollowExhaustedForTests,
} from './main-follow-http';
import { computeNextAlarmAt } from './main-follow-scheduling';
import { MemoryMainFollowStore } from './main-follow-store';
import {
  MAIN_FOLLOW_DRIVER_WORKFLOW,
  MAIN_FOLLOW_OIDC_AUDIENCE,
  REPOSITORY_OWNER_ID,
  type MainFollowOperation,
  type MainFollowStatus,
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

describe('GH-8471 POST /apps/:app/resolve-diverged (operator token only)', () => {
  const DIVERGED = 'd'.repeat(40);
  const op = (operation: MainFollowOperation) => {
    const res = runMainFollowOperation(store, (w) => w(), operation, T0);
    if (!res.ok) throw new Error(res.code);
    return res.value;
  };
  const calendar = () => store.readApp('calendar');
  function latch(queued: string | null = null, epoch = 1) {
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
            expectedQueuedSha: queued,
          },
        },
      ],
    });
    expect(calendar()?.liveDiverged).toBe(true);
    expect(calendar()?.liveDivergedEpoch).toBe(epoch);
  }
  // Work a reschedule would wake for, set up before the latch: a deploy in
  // flight on another app (alarms track in-flight deploys) and a SHA proven
  // ahead and queued for calendar.
  function queueWork() {
    for (const app of ['tasks', 'calendar']) {
      op({ op: 'syncLive', app, liveSha: SHA1 });
      op({
        op: 'enqueue',
        sha: SHA2,
        items: [
          {
            app,
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: SHA1,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      });
      if (app === 'tasks') op({ op: 'claim', maxCount: 1 });
    }
    expect(store.readApp('tasks')?.inFlight?.sha).toBe(SHA2);
    expect(calendar()?.queued?.sha).toBe(SHA2);
    // Control: a reschedule right now WOULD set an alarm.
    const status = op({ op: 'status' }) as MainFollowStatus;
    expect(computeNextAlarmAt(status.meta, status.apps, T0)).not.toBeNull();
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
    queueWork();
    latch(SHA2);
    const metaBefore = JSON.stringify(store.readMeta());
    const ok = await resolve({ token: OPERATOR, actor: 'ops' });
    expect(ok.status).toBe(200);
    // A deploy is in flight and work is queued, yet no alarm is set and no
    // wake is recorded.
    expect(alarmAt).toBeNull();
    expect(JSON.stringify(store.readMeta())).toBe(metaBefore);
    const entry = calendar();
    expect(entry?.queued?.sha).toBe(SHA2);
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

  it('refuses a reused ACK id (any letter case) on a later epoch with 409 and no write', async () => {
    latch();
    expect((await resolve({ token: OPERATOR, actor: 'ops' })).status).toBe(200);
    latch(null, 2);
    const before = JSON.stringify(calendar());
    for (const ackId of ['DESK-ACK-1', 'desk-ack-1', 'Desk-Ack-1']) {
      const res = await resolve({
        token: OPERATOR,
        actor: 'ops',
        body: { ...goodBody, expectedEpoch: 2, ackId },
      });
      expect(res.status).toBe(409);
      expect(JSON.stringify(calendar())).toBe(before);
    }
    const fresh = await resolve({
      token: OPERATOR,
      actor: 'ops',
      body: { ...goodBody, expectedEpoch: 2, ackId: 'DESK-ACK-2' },
    });
    expect(fresh.status).toBe(200);
    expect(
      calendar()?.liveDivergedResolutions?.map((r) => [r.epoch, r.ackId])
    ).toEqual([
      [1, 'DESK-ACK-1'],
      [2, 'DESK-ACK-2'],
    ]);
  });
});
