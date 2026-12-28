import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { roomName } from '../multiplayer/admission.ts';
import {
  createWorldRoom,
  EDUFEST_HALL_REVISION,
  type RoomEvent,
  type RoomSocket,
} from '../multiplayer/room.ts';
import { connectRoom, type RoomState } from '../multiplayer/room-client.ts';
import {
  handleRoomUpgrade,
  ROOM_SOCKET_PATH,
} from '../multiplayer/room-upgrade.ts';
import {
  handleWorldsSession,
  handleWorldsSessionStatus,
  resolveWorldsActor,
  WORLDS_SESSION_COOKIE,
} from './session.ts';

const origin = 'https://tuturuuu.com';
const sessionSecret = 'synthetic-worlds-session-fixture-key';
const roomSecret = 'synthetic-worlds-room-fixture-key-32-bytes';
const issuedAt = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const hourEnd = (issuedAt + HOUR_MS) / 1000;
const env = {
  WORLDS_VIEWER_ORIGIN: origin,
  TUTURUUU_APP_COORDINATION_SECRET: sessionSecret,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(issuedAt);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Web signs people in to Worlds for eight hours by default. */
const token = (userId = 'actor-1', expiresInSeconds = 8 * 60 * 60) =>
  createAppSessionToken(
    {
      targetApp: 'worlds',
      userId,
      email: 'alice@example.test',
      expiresInSeconds,
    },
    { secret: sessionSecret, now: new Date(issuedAt) }
  ).token;

const request = (path: string, session?: string, headers = {}) =>
  new Request(origin + path, {
    headers: {
      ...(session && { cookie: `${WORLDS_SESSION_COOKIE}=${session}` }),
      ...headers,
    },
  });

class FakeSocket implements RoomSocket {
  readyState = 1;
  events: RoomEvent[] = [];
  attachment: unknown;
  code?: number;
  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment() {
    return structuredClone(this.attachment);
  }
  send(value: string) {
    this.events.push(JSON.parse(value));
  }
  close(code?: number) {
    this.readyState = 3;
    this.code = code;
  }
}

/** The real upgrade handler in front of one real hall room. */
function hall() {
  const sockets: FakeSocket[] = [];
  const Room = createWorldRoom(() => edufestHall, {
    clock: Date.now,
    // Node cannot build a 101, so an admitted socket answers 200.
    upgrade: () => ({
      server: new FakeSocket(),
      response: new Response(null, { status: 200 }),
    }),
  });
  const names = { idFromName: (name: string) => name };
  const room = new Room(
    {
      id: roomName({
        worldId: edufestHall.id,
        revision: EDUFEST_HALL_REVISION,
        shard: 0,
      }),
      storage: { get: async () => undefined, put: async () => {} },
      acceptWebSocket: (socket) => sockets.push(socket as FakeSocket),
      getWebSockets: () => sockets.filter(({ readyState }) => readyState === 1),
    },
    { WORLDS_ROOM_ADMISSION_SECRET: roomSecret, WORLDS_ROOMS: names }
  );
  const join = async (session: string) =>
    (
      await handleRoomUpgrade(
        request(ROOM_SOCKET_PATH, session, { origin, upgrade: 'websocket' }),
        {
          ...env,
          WORLDS_ROOM_ADMISSION_SECRET: roomSecret,
          WORLDS_ROOMS: { ...names, get: () => room },
        }
      )
    ).status;
  return { join, room, sockets };
}

test('a Worlds sign-in counts for one hour from its issue, or less', () => {
  const actor = (session: string, at: number) =>
    resolveWorldsActor(request('/worlds/explore', session), env, at);
  const expected = { id: 'actor-1', sessionExpiresAt: hourEnd };
  expect(actor(token(), issuedAt)).toEqual(expected);
  expect(actor(token(), issuedAt + HOUR_MS - 1)).toEqual(expected);
  expect(actor(token(), issuedAt + HOUR_MS)).toBeNull();
  expect(actor(token('actor-1', 120), issuedAt)).toEqual({
    id: 'actor-1',
    sessionExpiresAt: issuedAt / 1000 + 120,
  });
});

test('the page can ask whether its sign-in still counts', () => {
  const status = (session?: string, path = '/worlds/api/session') =>
    handleWorldsSessionStatus(request(path, session), env).status;
  expect(status(token())).toBe(200);
  expect(status()).toBe(401);
  expect(status(token(), '/worlds/api/session/')).toBe(404);
  vi.setSystemTime(issuedAt + HOUR_MS);
  expect(status(token())).toBe(401);

  const url = origin + '/worlds/api/session';
  expect(
    handleWorldsSessionStatus(new Request(url, { method: 'POST' }), env).status
  ).toBe(405);
  // Not a sign-in problem, so the page must not send anyone to sign in.
  expect(
    handleWorldsSessionStatus(new Request(url), {
      WORLDS_VIEWER_ORIGIN: origin,
    }).status
  ).toBe(503);
  expect(
    handleWorldsSessionStatus(
      new Request('https://sibling.tuturuuu.com/worlds/api/session'),
      env
    ).status
  ).toBe(404);
});

test('a new connection is refused from the hour on', async () => {
  const { join, sockets } = hall();
  vi.setSystemTime(issuedAt + HOUR_MS - 1000);
  expect(await join(token('early'))).toBe(200);
  vi.setSystemTime(issuedAt + HOUR_MS);
  expect(await join(token('late'))).toBe(401);
  expect(sockets).toHaveLength(1);
});

test.each([
  ['its own move', 0],
  ['the move of somebody else', 2],
])('an open connection ends at the hour with %s', async (_name, mover) => {
  const { join, room, sockets } = hall();
  vi.setSystemTime(issuedAt + HOUR_MS - 5 * MINUTE_MS);
  // Two people whose hour ends, and one who signed in again just now.
  expect(await join(token('first'))).toBe(200);
  expect(await join(token('second'))).toBe(200);
  const fresh = createAppSessionToken(
    { targetApp: 'worlds', userId: 'fresh', expiresInSeconds: 8 * 60 * 60 },
    { secret: sessionSecret }
  ).token;
  expect(await join(fresh)).toBe(200);
  const [first, second, third] = sockets;
  if (!first || !second || !third) throw new Error('Missing sockets');
  for (const socket of [first, second])
    expect(socket.events[0]).toMatchObject({
      type: 'ready',
      leaseUntil: hourEnd,
    });

  const move = (socket: FakeSocket) => {
    const ready = socket.events[0];
    if (ready?.type !== 'ready') throw new Error('Not joined');
    const { x, z } = ready.self;
    return room.webSocketMessage(
      socket,
      JSON.stringify({ type: 'move', x, z: z - 0.5 })
    );
  };
  vi.setSystemTime(issuedAt + HOUR_MS - 1000);
  await move(first);
  expect(first.events.at(-1)?.type).not.toBe('ready');
  expect(first.readyState).toBe(1);

  const heard = [first.events.length, second.events.length];
  vi.setSystemTime(issuedAt + HOUR_MS);
  await move(sockets[mover] ?? first);
  // Both end, the silent one too, and neither hears of anything any more.
  expect([first.code, second.code]).toEqual([1008, 1008]);
  expect([first.events.length, second.events.length]).toEqual(heard);
  expect(third.readyState).toBe(1);
});

test('the page leaves the room by itself at the hour', () => {
  const opened: PageSocket[] = [];
  class PageSocket {
    static readonly OPEN = 1;
    readyState = 1;
    onmessage?: (event: { data: string }) => void;
    close = vi.fn();
    constructor() {
      opened.push(this);
    }
  }
  vi.stubGlobal('WebSocket', PageSocket);
  vi.setSystemTime(issuedAt + HOUR_MS - 5 * MINUTE_MS);
  const states: RoomState['status'][] = [];
  connectRoom(new URL('wss://tuturuuu.com/worlds/api/room'), ({ status }) =>
    states.push(status)
  );
  opened[0]?.onmessage?.({
    data: JSON.stringify({
      type: 'ready',
      self: { id: 'me', x: 1, z: 1 },
      peers: [],
      leaseUntil: hourEnd,
    }),
  });
  vi.advanceTimersByTime(5 * MINUTE_MS - 1);
  expect(states).toEqual(['joining', 'joined']);
  vi.advanceTimersByTime(1);
  expect(states).toEqual(['joining', 'joined', 'expired']);
  expect(opened[0]?.close).toHaveBeenCalledOnce();
});

test('the way back is a sign-in that Worlds accepts and that ends in the hall', async () => {
  const login = await handleWorldsSession(
    request('/worlds/login?nextUrl=%2Fworlds%2Fexplore%3Flang%3Dvi&lang=vi'),
    env
  );
  expect(login.status).toBe(303);
  const web = new URL(login.headers.get('Location') ?? '');
  expect(web.origin + web.pathname).toBe(
    `${origin}/api/v1/auth/cross-app-return`
  );
  const callback = new URL(web.searchParams.get('returnUrl') ?? '');
  callback.searchParams.set('targetApp', 'worlds');
  callback.searchParams.set('token', 'a'.repeat(64));
  vi.stubGlobal('fetch', async () =>
    Response.json({ valid: true, userId: 'actor-1', appSessionToken: token() })
  );
  const back = await handleWorldsSession(
    new Request(callback, {
      headers: { cookie: login.headers.getSetCookie()[0]?.split(';')[0] ?? '' },
    }),
    env
  );
  expect(back.headers.get('Location')).toBe('/worlds/explore?lang=vi');
  // The browser drops the cookie at the hour too.
  expect(back.headers.getSetCookie().at(-1)).toContain('Max-Age=3600;');
});
