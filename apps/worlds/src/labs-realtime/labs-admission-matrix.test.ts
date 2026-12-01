import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { describe, expect, it, vi } from 'vitest';
import { WORLDS_SESSION_COOKIE } from '../session/session.ts';
import {
  issueLabsAdmission,
  type LabsRole,
  labsRoomName,
} from './labs-admission.ts';
import {
  createLabsRoom,
  LABS_ROOM_PATH,
  LABS_STOP_PATH,
  MAX_LABS_ROOM_PLAYERS,
} from './labs-room.ts';
import {
  handleLabsRoomUpgrade,
  type LabsAccessVerifier,
  LABS_ROOM_INTERNAL_URL,
  LABS_SOCKET_PATH,
} from './labs-upgrade.ts';

const ORIGIN = 'https://tuturuuu.com';
const SESSION_SECRET = 'synthetic-labs-matrix-session-secret-key';
const ADMISSION_SECRET = 'synthetic-labs-matrix-admission-key-32b';
const STOP_SECRET = 'synthetic-labs-matrix-stop-secret-32b!!';
const SERVER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_SERVER_ID = '10000000-0000-4000-8000-000000000002';
const NOW = 1_800_000_000_000;
const CLOCK = () => NOW;
const actorUuid = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

type ActorKind =
  | 'anonymous'
  | 'signed-in-non-member'
  | 'member-without-labs-permission'
  | 'member-with-labs-permission'
  | 'staff';

type RoomState =
  | 'flag-off'
  | 'open'
  | 'already-connected'
  | 'full'
  | 'stopped'
  | 'wrong-room-owner';

const ACTORS: Record<
  ActorKind,
  { id: string | null; role: LabsRole | null; extra?: Record<string, string> }
> = {
  anonymous: { id: null, role: null },
  'signed-in-non-member': { id: actorUuid(101), role: null },
  'member-without-labs-permission': {
    id: actorUuid(102),
    role: null,
    extra: { 'x-workspace-role': 'member', 'x-labs-role': 'admin' },
  },
  'member-with-labs-permission': { id: actorUuid(103), role: 'member' },
  staff: { id: actorUuid(104), role: 'admin' },
};

class MatrixSocket {
  readyState = 1;
  attachment: unknown;
  closed?: number;
  send() {}
  close(code: number) {
    this.closed = code;
    this.readyState = 3;
  }
  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment() {
    return structuredClone(this.attachment);
  }
}

function switchingResponse() {
  const response = new Response();
  vi.spyOn(response, 'status', 'get').mockReturnValue(101);
  return response;
}

function sessionCookie(actorId: string) {
  const { token } = createAppSessionToken(
    { targetApp: 'worlds', userId: actorId, expiresInSeconds: 300 },
    { secret: SESSION_SECRET, now: new Date(NOW) }
  );
  return `${WORLDS_SESSION_COOKIE}=${token}`;
}

async function setupRoomHarness(state: RoomState, targetActor: ActorKind) {
  const sockets: MatrixSocket[] = [];
  const storage = new Map<string, boolean>();
  const persistence = {
    loadSnapshot: vi.fn(async () => ({ opSeq: '1', state: null })),
    appendUpdate: vi.fn(async () => ({ opSeq: '2' })),
  };
  const acceptWebSocket = vi.fn((s: MatrixSocket) => sockets.push(s));
  const storagePut = vi.fn(async (key: string, value: boolean) => {
    storage.set(key, value);
  });
  const Room = createLabsRoom({
    clock: CLOCK,
    upgrade: () => ({
      server: new MatrixSocket(),
      response: switchingResponse(),
    }),
  });
  const ownedServer =
    state === 'wrong-room-owner' ? OTHER_SERVER_ID : SERVER_ID;
  const doRooms = { idFromName: (name: string) => ({ toString: () => name }) };
  const room = new Room(
    {
      id: doRooms.idFromName(labsRoomName(ownedServer)),
      storage: { get: async (k: string) => storage.get(k), put: storagePut },
      acceptWebSocket,
      getWebSockets: () => sockets,
    },
    {
      WORLDS_LABS_ORIGIN: ORIGIN,
      WORLDS_LABS_ADMISSION_SECRET: ADMISSION_SECRET,
      WORLDS_LABS_STOP_SECRET: STOP_SECRET,
      WORLDS_LABS_ROOMS: doRooms,
      WORLDS_LABS_PERSISTENCE: persistence,
    }
  );

  async function seed(actorId: string, role: LabsRole = 'member') {
    const grant = await issueLabsAdmission(
      SERVER_ID,
      async () => ({ id: actorId, role, sessionExpiresAt: NOW / 1000 + 300 }),
      ADMISSION_SECRET,
      CLOCK
    );
    const res = await room.fetch(
      new Request(`https://worlds-labs-room.internal${LABS_ROOM_PATH}`, {
        headers: {
          origin: ORIGIN,
          upgrade: 'websocket',
          authorization: `Bearer ${grant}`,
        },
      })
    );
    expect(res.status).toBe(101);
  }

  if (state === 'already-connected') {
    const actor = ACTORS[targetActor];
    await seed(actor.id ?? actorUuid(1), actor.role ?? 'member');
  } else if (state === 'full') {
    for (let i = 0; i < MAX_LABS_ROOM_PLAYERS; i++) await seed(actorUuid(i));
  } else if (state === 'stopped') {
    const stopGrant = await issueLabsAdmission(
      SERVER_ID,
      async () => ({
        id: ACTORS.staff.id!,
        role: 'admin',
        sessionExpiresAt: NOW / 1000 + 300,
      }),
      STOP_SECRET,
      CLOCK,
      'stop'
    );
    const stopRes = await room.fetch(
      new Request(`https://worlds-labs-room.internal${LABS_STOP_PATH}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${stopGrant}` },
      })
    );
    expect(stopRes.status).toBe(204);
  }

  acceptWebSocket.mockClear();
  storagePut.mockClear();
  persistence.loadSnapshot.mockClear();
  persistence.appendUpdate.mockClear();

  const idFromName = vi.fn((name: string) => ({ toString: () => name }));
  const get = vi.fn(() => ({
    fetch: (request: Request) => {
      const url = new URL(request.url);
      if (url.href !== LABS_ROOM_INTERNAL_URL) {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      url.pathname = LABS_ROOM_PATH;
      return room.fetch(new Request(url, request));
    },
  }));
  const verifyAccess = vi.fn<LabsAccessVerifier>(async ({ actorId }) => {
    const matched = Object.values(ACTORS).find((entry) => entry.id === actorId);
    return matched?.role ?? null;
  });

  return {
    env: {
      WORLDS_CONSOLIDATION_ENABLED: state === 'flag-off' ? 'false' : 'true',
      WORLDS_VIEWER_ORIGIN: ORIGIN,
      TUTURUUU_APP_COORDINATION_SECRET: SESSION_SECRET,
      WORLDS_LABS_ADMISSION_SECRET: ADMISSION_SECRET,
      WORLDS_LABS_ROOMS: { idFromName, get },
    },
    room,
    sockets,
    storagePut,
    acceptWebSocket,
    persistence,
    idFromName,
    get,
    verifyAccess,
  };
}

function joinRequest(kind: ActorKind) {
  const actor = ACTORS[kind];
  return new Request(`${ORIGIN}${LABS_SOCKET_PATH}?serverId=${SERVER_ID}`, {
    method: 'GET',
    headers: {
      origin: ORIGIN,
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      ...(actor.id ? { cookie: sessionCookie(actor.id) } : {}),
      ...actor.extra,
    },
  });
}

type StatusCode = 101 | 401 | 403 | 404 | 409 | 429 | 503;

const ADMITTED_STATE_STATUS: Record<
  Exclude<RoomState, 'flag-off'>,
  StatusCode
> = {
  open: 101,
  'already-connected': 409,
  full: 429,
  stopped: 503,
  'wrong-room-owner': 403,
};

function expectedOutcome(
  state: RoomState,
  actor: ActorKind
): [StatusCode, boolean] {
  if (state === 'flag-off') return [404, false];
  if (actor === 'anonymous') return [401, false];
  if (
    actor === 'signed-in-non-member' ||
    actor === 'member-without-labs-permission'
  ) {
    return [403, false];
  }
  return [ADMITTED_STATE_STATUS[state], true];
}

const ALL_STATES: RoomState[] = [
  'flag-off',
  'open',
  'already-connected',
  'full',
  'stopped',
  'wrong-room-owner',
];

const MATRIX = ALL_STATES.flatMap((state) =>
  (Object.keys(ACTORS) as ActorKind[]).map((actor) => {
    const [expectedStatus, reachesRoom] = expectedOutcome(state, actor);
    return { actor, state, expectedStatus, reachesRoom };
  })
);

describe('Labs room admission denial matrix', () => {
  it.each(MATRIX)(
    '$actor on $state room -> $expectedStatus',
    async ({ actor, state, expectedStatus, reachesRoom }) => {
      const h = await setupRoomHarness(state, actor);
      const beforeSockets = h.sockets.length;
      const response = await handleLabsRoomUpgrade(
        joinRequest(actor),
        h.env,
        h.verifyAccess,
        CLOCK
      );

      expect(response.status).toBe(expectedStatus);
      if (expectedStatus === 101) {
        expect(h.acceptWebSocket).toHaveBeenCalledTimes(1);
        expect(h.sockets).toHaveLength(beforeSockets + 1);
        expect(h.sockets.at(-1)?.attachment).toMatchObject({
          serverId: SERVER_ID,
          participant: { actorId: ACTORS[actor].id, role: ACTORS[actor].role },
        });
        return;
      }

      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('authorization')).toBeNull();
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await response.text()).toBe('');
      expect(h.acceptWebSocket).not.toHaveBeenCalled();
      expect(h.sockets).toHaveLength(beforeSockets);
      expect(h.persistence.loadSnapshot).not.toHaveBeenCalled();
      expect(h.persistence.appendUpdate).not.toHaveBeenCalled();
      expect(h.storagePut).not.toHaveBeenCalled();
      if (!reachesRoom) {
        expect(h.idFromName).not.toHaveBeenCalled();
        expect(h.get).not.toHaveBeenCalled();
      } else {
        expect(h.get).toHaveBeenCalledTimes(1);
      }
    }
  );

  it.each(Object.keys(ACTORS) as ActorKind[])(
    'operator stop fence denies %s unless staff holds a stop-audience grant',
    async (kind) => {
      const h = await setupRoomHarness(
        'already-connected',
        'member-with-labs-permission'
      );
      const liveSocket = h.sockets[0]!;
      const actor = ACTORS[kind];
      const stopGrant = actor.id
        ? await issueLabsAdmission(
            SERVER_ID,
            async () =>
              actor.role
                ? {
                    id: actor.id!,
                    role: actor.role,
                    sessionExpiresAt: NOW / 1000 + 300,
                  }
                : null,
            STOP_SECRET,
            CLOCK,
            'stop'
          )
        : null;

      if (kind !== 'staff') {
        expect(stopGrant).toBeNull();
        const joinGrant =
          actor.id && actor.role
            ? await issueLabsAdmission(
                SERVER_ID,
                async () => ({
                  id: actor.id!,
                  role: actor.role!,
                  sessionExpiresAt: NOW / 1000 + 300,
                }),
                ADMISSION_SECRET,
                CLOCK,
                'join'
              )
            : null;
        const denied = await h.room.fetch(
          new Request(`https://worlds-labs-room.internal${LABS_STOP_PATH}`, {
            method: 'POST',
            headers: joinGrant ? { authorization: `Bearer ${joinGrant}` } : {},
          })
        );
        expect(denied.status).toBe(401);
        expect(denied.headers.get('cache-control')).toBe('no-store');
        expect(await denied.text()).toBe('');
        expect(h.storagePut).not.toHaveBeenCalled();
        expect(liveSocket.closed).toBeUndefined();
        return;
      }

      expect(stopGrant).toBeTruthy();
      const stopped = await h.room.fetch(
        new Request(`https://worlds-labs-room.internal${LABS_STOP_PATH}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${stopGrant}` },
        })
      );
      expect(stopped.status).toBe(204);
      expect(h.storagePut).toHaveBeenCalledExactlyOnceWith(
        'labs:stopped:v1',
        true
      );
      expect(liveSocket.closed).toBe(1001);
    }
  );
});
