import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worldsCloudflareConfig from '../../cloudflare.config.ts';
import {
  issueLabsAdmission,
  labsRoomName,
} from '../labs-realtime/labs-admission.ts';
import { LABS_STOP_PATH } from '../labs-realtime/labs-room.ts';
import {
  type LabsAccessVerifier,
  LABS_ROOM_INTERNAL_URL,
  LABS_SOCKET_PATH,
} from '../labs-realtime/labs-upgrade.ts';
import type { LabsSimulationDependencies } from '../labs-simulation/scheduled-handler.ts';
import { ROOM_SOCKET_PATH } from '../multiplayer/room-protocol.ts';
import { WORLDS_SESSION_COOKIE } from '../session/session.ts';
import type {
  createWorldsWorker as CreateWorldsWorker,
  LabsRoom as LabsRoomClass,
} from '../worker.ts';

vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: () => new Response(null, { status: 404 }) },
}));

const ORIGIN = 'https://tuturuuu.com';
const SESSION_SECRET = 'synthetic-worlds-route-gate-session-key';
const LABS_SECRET = 'synthetic-worlds-route-gate-labs-key-32b';
const STOP_SECRET = 'synthetic-worlds-route-gate-stop-key-32b';
const ROOM_SECRET = 'synthetic-worlds-route-gate-room-key-32b';
const SERVER_ID = '00000000-0000-4000-8000-000000000010';
const STAFF_ID = '00000000-0000-4000-8000-000000000099';
const MEMBER_ID = '00000000-0000-4000-8000-000000000020';
const NOW = 1_800_000_000_000;
const NOW_SECONDS = Math.floor(NOW / 1000);
const CLOCK = () => NOW;

let createWorldsWorker: typeof CreateWorldsWorker;
let LabsRoom: typeof LabsRoomClass;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.resetModules();
  ({ createWorldsWorker, LabsRoom } = await import('../worker.ts'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function sessionCookie(userId: string, targetApp = 'worlds') {
  const { token } = createAppSessionToken(
    { targetApp, userId, email: 'alice@example.test', expiresInSeconds: 300 },
    { secret: SESSION_SECRET, now: new Date(NOW) }
  );
  return `${WORLDS_SESSION_COOKIE}=${token}`;
}

function switchingResponse() {
  const response = new Response();
  vi.spyOn(response, 'status', 'get').mockReturnValue(101);
  return response;
}

function createWorkerFixture(flagValue: string | undefined) {
  const labsRoomFetch = vi.fn(async () => switchingResponse());
  const worldRoomFetch = vi.fn(async (_request: Request) =>
    switchingResponse()
  );
  const labsGet = vi.fn(() => ({ fetch: labsRoomFetch }));
  const worldGet = vi.fn(() => ({ fetch: worldRoomFetch }));
  const verifyAccess = vi.fn<LabsAccessVerifier>().mockResolvedValue('admin');
  const store = {
    isStopped: vi.fn(async () => false),
    listServers: vi.fn(async () => [SERVER_ID]),
    claim: vi.fn(async () => 'claim-1'),
    finish: vi.fn(async () => {}),
  };
  const execute = vi.fn(async () => {});
  const simulation: LabsSimulationDependencies = {
    store,
    executor: {
      planAction: vi.fn(async () => ({
        kind: 'llm' as const,
        maxSpendUnits: 1,
        execute,
      })),
    },
    limits: {
      maxServersPerRun: 1,
      maxActionsPerServer: 1,
      maxLlmSpendPerTick: 1,
      maxRetries: 0,
    },
  };
  const worker = createWorldsWorker({
    checkAccount: async () => true,
    verifyAccess,
    simulation,
  });
  const env = {
    WORLDS_CONSOLIDATION_ENABLED: flagValue,
    WORLDS_LABS_CRON_ENABLED: 'true',
    WORLDS_VIEWER_ORIGIN: ORIGIN,
    TUTURUUU_APP_COORDINATION_SECRET: SESSION_SECRET,
    WORLDS_ROOM_ADMISSION_SECRET: ROOM_SECRET,
    WORLDS_LABS_ADMISSION_SECRET: LABS_SECRET,
    WORLDS_LABS_STOP_SECRET: STOP_SECRET,
    WORLDS_ROOMS: {
      idFromName: (name: string) => ({ toString: () => name }),
      get: worldGet,
    },
    WORLDS_LABS_ROOMS: {
      idFromName: (name: string) => ({ toString: () => name }),
      get: labsGet,
    },
  };
  return {
    worker,
    env,
    verifyAccess,
    labsGet,
    worldGet,
    worldRoomFetch,
    store,
    execute,
  };
}

function createLabsDoFixture(flagValue: string | undefined) {
  const storage = new Map<string, boolean>();
  const acceptWebSocket = vi.fn();
  const rooms = { idFromName: (name: string) => ({ toString: () => name }) };
  const room = new LabsRoom(
    {
      id: rooms.idFromName(labsRoomName(SERVER_ID)),
      storage: {
        get: async (key: string) => storage.get(key),
        put: async (key: string, value: boolean) => {
          storage.set(key, value);
        },
      },
      acceptWebSocket,
      getWebSockets: () => [],
    } as never,
    {
      WORLDS_CONSOLIDATION_ENABLED: flagValue,
      WORLDS_VIEWER_ORIGIN: ORIGIN,
      WORLDS_LABS_ADMISSION_SECRET: LABS_SECRET,
      WORLDS_LABS_STOP_SECRET: STOP_SECRET,
      WORLDS_LABS_ROOMS: rooms,
      WORLDS_LABS_PERSISTENCE: {
        loadSnapshot: vi.fn(async () => ({ opSeq: '1', state: null })),
        appendUpdate: vi.fn(async () => ({ opSeq: '2' })),
      },
    }
  );
  return { room, storage, acceptWebSocket };
}

describe('Worlds deployment config default', () => {
  it('ships with consolidation and Labs cron disabled by default', () => {
    const env = worldsCloudflareConfig.worker.env;
    expect(env.WORLDS_CONSOLIDATION_ENABLED).toMatchObject({
      type: 'text',
      value: 'false',
    });
    expect(env.WORLDS_LABS_CRON_ENABLED).toMatchObject({
      type: 'text',
      value: 'false',
    });
  });
});

describe('Worlds Worker and Durable Object route gates', () => {
  it.each([undefined, '', 'false', 'TRUE', '1', ' true '])(
    'gates Labs socket, Labs DO, and Labs cron for staff when flag is %j',
    async (flagValue) => {
      const f = createWorkerFixture(flagValue);
      const labsResponse = await f.worker.fetch(
        new Request(`${ORIGIN}${LABS_SOCKET_PATH}?serverId=${SERVER_ID}`, {
          headers: {
            origin: ORIGIN,
            upgrade: 'websocket',
            cookie: sessionCookie(STAFF_ID),
          },
        }),
        f.env
      );
      expect(labsResponse.status).toBe(404);
      expect(labsResponse.headers.get('cache-control')).toBe('no-store');
      expect(await labsResponse.text()).toBe('');
      expect(f.verifyAccess).not.toHaveBeenCalled();
      expect(f.labsGet).not.toHaveBeenCalled();

      const adminGrant = await issueLabsAdmission(
        SERVER_ID,
        async () => ({
          id: STAFF_ID,
          role: 'admin',
          sessionExpiresAt: NOW_SECONDS + 300,
        }),
        LABS_SECRET,
        CLOCK
      );
      expect(adminGrant).toBeTruthy();

      const doFixture = createLabsDoFixture(flagValue);
      const doResponse = await doFixture.room.fetch(
        new Request(LABS_ROOM_INTERNAL_URL, {
          headers: {
            origin: ORIGIN,
            upgrade: 'websocket',
            authorization: `Bearer ${adminGrant}`,
          },
        })
      );
      expect(doResponse.status).toBe(404);
      expect(doResponse.headers.get('cache-control')).toBe('no-store');
      expect(await doResponse.text()).toBe('');
      expect(doFixture.acceptWebSocket).not.toHaveBeenCalled();

      const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
      f.worker.scheduled({ scheduledTime: 1_790_000_000_000 }, f.env, {
        waitUntil,
      });
      expect(await waitUntil.mock.calls[0]?.[0]).toEqual({
        status: 'disabled',
      });
      expect(f.store.claim).not.toHaveBeenCalled();
      expect(f.store.listServers).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
    }
  );

  it('rejects non-canonical Labs DO URLs when flag is on while keeping operator stop reachable', async () => {
    const doFixture = createLabsDoFixture('true');
    const wrongUrl = await doFixture.room.fetch(
      new Request('https://worlds-labs-room.internal/labs/room', {
        headers: { origin: ORIGIN, upgrade: 'websocket' },
      })
    );
    expect(wrongUrl.status).toBe(404);
    expect(doFixture.acceptWebSocket).not.toHaveBeenCalled();

    const stopFixture = createLabsDoFixture('false');
    const stopGrant = await issueLabsAdmission(
      SERVER_ID,
      async () => ({
        id: STAFF_ID,
        role: 'admin',
        sessionExpiresAt: NOW_SECONDS + 300,
      }),
      STOP_SECRET,
      CLOCK,
      'stop'
    );
    const stopResponse = await stopFixture.room.fetch(
      new Request(`https://worlds-labs-room.internal${LABS_STOP_PATH}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${stopGrant}` },
      })
    );
    expect(stopResponse.status).toBe(204);
    expect(stopFixture.storage.get('labs:stopped:v1')).toBe(true);
  });

  it('does not return a label if the session expires while Web checks it', async () => {
    const f = createWorkerFixture('true');
    vi.setSystemTime(NOW + 299_000);
    const checkAccount = vi.fn(async () => {
      vi.setSystemTime(NOW + 300_000);
      return true;
    });
    const response = await createWorldsWorker({ checkAccount }).fetch(
      new Request(ORIGIN + '/worlds/api/session', {
        headers: { cookie: sessionCookie(MEMBER_ID) },
      }),
      f.env
    );
    expect(checkAccount).toHaveBeenCalledOnce();
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('');
  });

  it('refuses a stale account before status, room admission or a Labs read', async () => {
    const f = createWorkerFixture('true');
    const checkAccount = vi.fn(async () => false);
    const worker = createWorldsWorker({
      checkAccount,
      verifyAccess: f.verifyAccess,
    });
    for (const path of [
      '/worlds/api/session',
      ROOM_SOCKET_PATH,
      LABS_SOCKET_PATH + '?serverId=' + SERVER_ID,
    ]) {
      const response = await worker.fetch(
        new Request(ORIGIN + path, {
          headers: {
            origin: ORIGIN,
            upgrade: 'websocket',
            cookie: sessionCookie(MEMBER_ID),
          },
        }),
        f.env
      );
      expect(response.status).toBe(401);
    }
    expect(checkAccount).toHaveBeenCalledTimes(3);
    const offline = createWorldsWorker({ checkAccount: async () => null });
    const status = await offline.fetch(
      new Request(ORIGIN + '/worlds/api/session', {
        headers: { cookie: sessionCookie(MEMBER_ID) },
      }),
      f.env
    );
    expect(status.status).toBe(503);
    expect(f.verifyAccess).not.toHaveBeenCalled();
    expect(f.worldGet).not.toHaveBeenCalled();
    expect(f.labsGet).not.toHaveBeenCalled();
  });

  it('allows only intended actors onto Labs and Explore sockets when flag is on', async () => {
    const f = createWorkerFixture('true');
    const labsUrl = `${ORIGIN}${LABS_SOCKET_PATH}?serverId=${SERVER_ID}`;

    const anonLabs = await f.worker.fetch(
      new Request(labsUrl, {
        headers: { origin: ORIGIN, upgrade: 'websocket' },
      }),
      f.env
    );
    expect(anonLabs.status).toBe(401);
    expect(f.verifyAccess).not.toHaveBeenCalled();

    f.verifyAccess.mockResolvedValueOnce(null);
    const nonMemberLabs = await f.worker.fetch(
      new Request(labsUrl, {
        headers: {
          origin: ORIGIN,
          upgrade: 'websocket',
          cookie: sessionCookie(MEMBER_ID),
        },
      }),
      f.env
    );
    expect(nonMemberLabs.status).toBe(403);
    expect(f.labsGet).not.toHaveBeenCalled();

    f.verifyAccess.mockResolvedValueOnce('member');
    const memberLabs = await f.worker.fetch(
      new Request(labsUrl, {
        headers: {
          origin: ORIGIN,
          upgrade: 'websocket',
          cookie: sessionCookie(MEMBER_ID),
        },
      }),
      f.env
    );
    expect(memberLabs.status).toBe(101);
    expect(f.labsGet).toHaveBeenCalledTimes(1);

    const anonExplore = await f.worker.fetch(
      new Request(`${ORIGIN}${ROOM_SOCKET_PATH}`, {
        headers: { origin: ORIGIN, upgrade: 'websocket' },
      }),
      f.env
    );
    expect(anonExplore.status).toBe(401);
    expect(f.worldGet).not.toHaveBeenCalled();

    const cookie = sessionCookie(MEMBER_ID);
    const status = await f.worker.fetch(
      new Request(ORIGIN + '/worlds/api/session', { headers: { cookie } }),
      f.env
    );
    expect(status.headers.get('cache-control')).toBe('no-store');
    const account = (await status.json()) as { binding: string };
    expect(account).toEqual({
      label: 'a***@example.test',
      binding: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
    const join = (session: string, binding: string, worker = f.worker) =>
      worker.fetch(
        new Request(ORIGIN + ROOM_SOCKET_PATH, {
          headers: {
            origin: ORIGIN,
            upgrade: 'websocket',
            cookie: session,
            'sec-websocket-protocol': 'worlds-v1, ' + binding,
          },
        }),
        f.env
      );
    // Both Web and Worlds switched after the label was shown.
    expect((await join(sessionCookie(STAFF_ID), account.binding)).status).toBe(
      401
    );
    const missing = await f.worker.fetch(
      new Request(ORIGIN + ROOM_SOCKET_PATH, {
        headers: {
          origin: ORIGIN,
          upgrade: 'websocket',
          cookie,
          'sec-websocket-protocol': 'worlds-v1',
        },
      }),
      f.env
    );
    expect(missing.status).toBe(401);
    expect((await join(cookie, 'wrong')).status).toBe(401);
    const switchedWeb = createWorldsWorker({ checkAccount: async () => false });
    expect((await join(cookie, account.binding, switchedWeb)).status).toBe(401);
    expect(f.worldGet).not.toHaveBeenCalled();
    const memberExplore = await join(cookie, account.binding);
    const forwarded = f.worldRoomFetch.mock.calls[0]?.[0];
    if (!forwarded) throw new Error('Expected a room upgrade');
    expect(forwarded.headers.get('sec-websocket-protocol')).toBe('worlds-v1');
    expect(forwarded.headers.get('cookie')).toBeNull();
    expect(forwarded.url).not.toContain(account.binding);
    expect([...forwarded.headers.values()].join(' ')).not.toContain(
      account.binding
    );
    expect(memberExplore.status).toBe(101);
    expect(f.worldGet).toHaveBeenCalledTimes(1);
    // A second explicit Join can reuse the binding while both identities match.
    expect((await join(cookie, account.binding)).status).toBe(101);
    expect(f.worldGet).toHaveBeenCalledTimes(2);
  });
});

it('stops Labs page checks while disabled and rechecks the manager after a failed read', async () => {
  const check = vi
    .fn(async (_request: Request) => Response.json({ isAdmin: true }))
    .mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', check);
  const load = (flag: string) => {
    const { worker, env } = createWorkerFixture(flag);
    return worker.fetch(
      new Request(ORIGIN + '/worlds/labs', {
        headers: {
          cookie: 'sb-fixture-auth-token=sample; __Secure-worlds_session=omit',
        },
      }),
      env
    );
  };
  const closed = await load('false');
  expect(closed.status).toBe(404); // Start fixture handles the feature gate.
  expect(closed.headers.has('cache-control')).toBe(false);
  expect(check).not.toHaveBeenCalled();
  expect((await load('true')).status).toBe(503);
  expect(check).toHaveBeenCalledTimes(1);
  const response = await load('true');
  expect(response.status).toBe(404); // The test Start entry returns 404.
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(check).toHaveBeenCalledTimes(2);
  expect(check.mock.calls[0]?.[0].headers.get('cookie')).toBe(
    'sb-fixture-auth-token=sample'
  );
  await load('false');
  expect(check).toHaveBeenCalledTimes(2);
});

it.each([
  '/worlds/%6cabs',
  '/worlds/LABS',
  '/worlds/labs%2Frequest-access',
  '/worlds//labs',
])('rejects noncanonical Labs page %s before access checks', async (path) => {
  const check = vi.fn();
  vi.stubGlobal('fetch', check);
  const { worker, env } = createWorkerFixture('true');
  const response = await worker.fetch(new Request(ORIGIN + path), env);
  expect(response.status).toBe(404);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(check).not.toHaveBeenCalled();
});
