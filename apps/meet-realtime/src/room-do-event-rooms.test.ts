import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { observeRoomConnections } from '../../../packages/realtime/src/meet/room-lifecycle';
import { MeetRoomDurableObject } from './room-do';
import type { MeetRoomEnv } from './room-env';
import type { RoomServiceState } from './room-service';

const start = Date.parse('2026-11-29T00:00:00Z');
const meetingId = '8ea00000-0000-4000-8000-000000000001';
const wsId = '00000000-0000-0000-0000-000000000000';
const roomId = `${wsId}:${meetingId}`;
const token = meetRealtimeTokenPayloadSchema.parse({
  eventRoom: {
    waitingRoom: true,
    allowAnonymousGuests: false,
    recording: false,
    transcription: false,
    mira: false,
    pinnedQr: true,
  },
  limits: { maxParticipants: 2, maxPublishers: 2, maxViewers: 2 },
  meetingId,
  meetingApp: 'meet',
  roomId,
  wsId,
  userId: '8ea00000-0000-4000-8000-000000000002',
  role: 'host',
  scopes: ['meet:server'],
  exp: (start + 600_000) / 1000,
});

function fixture() {
  const initial = admitOrHold(
    {
      ...createMeetRoomSnapshot(),
      eventRoom: { roomId, checkedUntil: start + 60_000 },
    },
    token,
    new Date(start).toISOString()
  ).state;
  let snapshot: RoomServiceState = observeRoomConnections(
    initial,
    new Set([token.userId]),
    start,
    token
  );
  let deadline: number | null = null;
  const socket = {
    readyState: WebSocket.OPEN as number,
    deserializeAttachment: () => ({ token }),
    send: () => {},
    close() {
      this.readyState = WebSocket.CLOSED;
    },
  };
  const state = {
    storage: {
      get: async (key: string) =>
        key === 'snapshot' ? structuredClone(snapshot) : undefined,
      put: async (key: string, value: RoomServiceState) => {
        if (key === 'snapshot') snapshot = structuredClone(value);
      },
      getAlarm: async () => deadline,
      setAlarm: async (time: number) => {
        deadline = time;
      },
    },
    getWebSockets: () => [socket],
    setWebSocketAutoResponse: () => {},
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
  } as unknown as DurableObjectState;
  const env = {
    MEET_EVENT_ROOMS_ENABLED: 'true',
    MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN: 'https://tuturuuu.com',
    MEET_REALTIME_TOKEN_SECRET: 'disposable-test-secret',
  } as MeetRoomEnv;
  return {
    instance: () => new MeetRoomDurableObject(state, env),
    socket,
    env,
    snapshot: () => snapshot,
    deadline: () => deadline,
    resetAlarm: () => {
      deadline = null;
    },
  };
}

Object.assign(globalThis, { WebSocketRequestResponsePair: class {} });

test('event calls survive the tier duration and an empty-room alarm', async (t) => {
  const f = fixture();
  let now = start + 7_200_001;
  t.mock.method(Date, 'now', () => now);
  const readPolicy = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 204 })
  );
  await f.instance().alarm();
  assert.equal(f.snapshot().ended, false);
  assert.equal(f.snapshot().budget?.expiresAt, undefined);
  assert.equal(readPolicy.mock.callCount(), 1);
  f.socket.readyState = WebSocket.CLOSED;
  const room = f.instance();
  await room.webSocketClose(f.socket as unknown as WebSocket, 1000);
  f.resetAlarm();
  now = start + 86_400_000;
  await room.alarm();
  assert.equal(f.snapshot().ended, false);
  assert.equal(f.deadline(), null);
  assert.equal(readPolicy.mock.callCount(), 1);
});

for (const stop of ['global', 'per-room'] as const) {
  test(`${stop} stop persists across reload and blocks older tokens`, async (t) => {
    const f = fixture();
    t.mock.method(Date, 'now', () => start + 60_001);
    const readPolicy = t.mock.method(
      globalThis,
      'fetch',
      async () => new Response(null, { status: 410 })
    );
    if (stop === 'global') f.env.MEET_EVENT_ROOMS_ENABLED = 'false';
    await f.instance().alarm();
    assert.equal(f.snapshot().eventRoom?.stopped, true);
    assert.equal(f.snapshot().ended, true);
    assert.equal(f.socket.readyState, WebSocket.CLOSED);
    assert.equal(readPolicy.mock.callCount(), stop === 'global' ? 0 : 1);

    f.env.MEET_EVENT_ROOMS_ENABLED = 'true';
    f.resetAlarm();
    const response = await f.instance().fetch(
      new Request('https://call.invalid/room-state', {
        headers: { 'x-meet-token': JSON.stringify(token) },
      })
    );
    assert.equal(response.status, 410);
    await f.instance().alarm();
    assert.equal(f.deadline(), null);
    assert.equal(readPolicy.mock.callCount(), stop === 'global' ? 0 : 1);
  });
}

test('event room capacity stays independent of tier limits and reserves the host slot', () => {
  const state = {
    ...createMeetRoomSnapshot(),
    eventRoom: { roomId, checkedUntil: start + 60_000 },
  };
  const attendee = {
    ...token,
    role: 'speaker' as const,
    userId: '8ea00000-0000-4000-8000-000000000003',
    admission: 'lobby' as const,
  };
  const waiting = admitOrHold(
    state,
    attendee,
    new Date(start).toISOString()
  ).state;
  const extra = admitOrHold(
    waiting,
    { ...attendee, userId: '8ea00000-0000-4000-8000-000000000004' },
    new Date(start).toISOString()
  );
  assert.ok(
    extra.reply.some(
      (message) =>
        message.type === 'error' &&
        message.error === 'participant_limit_reached'
    )
  );
  assert.ok(
    admitOrHold(waiting, token, new Date(start).toISOString()).state.presence[
      token.userId
    ]
  );
  const ordinary = admitOrHold(
    createMeetRoomSnapshot(),
    { ...token, eventRoom: undefined },
    new Date(start).toISOString()
  );
  assert.equal(ordinary.state.budget?.expiresAt, start + 7_200_000);
});
