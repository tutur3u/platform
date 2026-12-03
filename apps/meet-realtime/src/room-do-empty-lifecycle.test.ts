import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { observeRoomConnections } from '../../../packages/realtime/src/meet/room-lifecycle';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';
import type { RoomServiceState } from './room-service';

const start = Date.parse('2026-10-06T00:00:00Z');
const token = meetRealtimeTokenPayloadSchema.parse({
  exp: 2000000000,
  limits: {},
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  mode: 'call',
  role: 'host',
  roomId: 'room',
  scopes: ['meet:server'],
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
});
Object.assign(globalThis, { WebSocketRequestResponsePair: class {} });
function fixture(joinToken = token) {
  let clock = start;
  const OriginalDate = Date;
  globalThis.Date = class extends OriginalDate {
    constructor(value?: string | number) {
      super(value ?? clock);
    }
    static override now() {
      return clock;
    }
  } as unknown as DateConstructor;
  const initial = observeRoomConnections(
    admitOrHold(
      createMeetRoomSnapshot(),
      joinToken,
      new Date(start).toISOString()
    ).state,
    new Set([joinToken.userId]),
    start,
    joinToken
  );
  const values = new Map<string, unknown>([['snapshot', initial]]);
  let deadline: number | null = null;
  const storage = {
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
    getAlarm: async () => deadline,
    setAlarm: async (next: number) => {
      deadline = next;
    },
  };
  const socket = {
    readyState: WebSocket.OPEN as number,
    deserializeAttachment: () => ({ token: joinToken }),
    send: () => {},
    close: () => {},
  };
  const sockets = [socket];
  const state = {
    storage,
    setWebSocketAutoResponse: () => {},
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
  } as unknown as DurableObjectState;
  const room = new MeetRoomDurableObject(state, {} as MeetRoomEnv);
  const sent: { type: string }[] = [];
  (
    room as unknown as { broadcast: (messages: { type: string }[]) => void }
  ).broadcast = (messages) => sent.push(...messages);
  return {
    room,
    socket,
    sockets,
    storage,
    sent,
    values,
    state,
    clock: (next: number) => {
      clock = next;
    },
    restore: () => {
      globalThis.Date = OriginalDate;
    },
    snapshot: () => values.get('snapshot') as typeof initial,
    alarm: async () => {
      deadline = null;
      await room.alarm();
    },
    deadline: () => deadline,
  };
}
test('durable alarm ends five minutes from disconnect, not presence grace', async () => {
  const f = fixture();
  try {
    f.clock(start + 1000);
    f.socket.readyState = WebSocket.CLOSED;
    await f.room.webSocketClose(f.socket as unknown as WebSocket, 1006);
    assert.equal(f.snapshot().lifecycle!.emptySince, start + 1000);
    f.clock(start + 31001);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
    assert.equal(f.deadline(), start + 301000);
    f.clock(start + 300999);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
    f.clock(start + 301000);
    await f.alarm();
    assert.equal(f.snapshot().ended, true);
    assert.equal(
      f.sent.filter((message) => message.type === 'room.ended').length,
      1
    );
    await f.alarm();
    assert.equal(
      f.sent.filter((message) => message.type === 'room.ended').length,
      1
    );
  } finally {
    f.restore();
  }
});
test('a seven-day room still ends on the empty-room alarm without rearming', async () => {
  const f = fixture(
    meetRealtimeTokenPayloadSchema.parse({
      ...token,
      limits: { maxRoomDurationSeconds: 604800 },
    })
  );
  try {
    assert.equal(f.snapshot().budget?.expiresAt, start + 604800000);
    f.socket.readyState = WebSocket.CLOSED;
    await f.room.webSocketClose(f.socket as unknown as WebSocket, 1000);
    assert.equal(f.deadline(), start + 300000);
    f.clock(start + 300000);
    await f.alarm();
    assert.equal(f.snapshot().ended, true);
    assert.equal(f.deadline(), null);
    await f.alarm();
    assert.equal(f.deadline(), null);
    assert.equal(
      f.sent.filter((message) => message.type === 'room.ended').length,
      1
    );
  } finally {
    f.restore();
  }
});

test('quiet calls and another open socket never start an empty timer', async () => {
  const f = fixture();
  try {
    f.clock(start + 45 * 60000);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
    assert.equal(f.snapshot().lifecycle!.emptySince, undefined);
    f.sockets.push({ ...f.socket });
    f.socket.readyState = WebSocket.CLOSED;
    await f.room.webSocketClose(f.socket as unknown as WebSocket, 1000);
    assert.equal(f.snapshot().lifecycle!.emptySince, undefined);
    assert.ok(f.snapshot().presence[token.userId]);
  } finally {
    f.restore();
  }
});
test('hibernated reload retains the original deadline', async () => {
  const f = fixture();
  try {
    f.socket.readyState = WebSocket.CLOSED;
    await f.room.webSocketClose(f.socket as unknown as WebSocket, 1000);
    f.clock(start + 300000);
    const reloaded = new MeetRoomDurableObject(f.state, {} as MeetRoomEnv);
    await reloaded.alarm();
    assert.equal(f.snapshot().ended, true);
    assert.equal(f.snapshot().budget!.expiresAt, start + 2 * 60 * 60000);
  } finally {
    f.restore();
  }
});
test('a recovered open socket cancels an old deadline', async () => {
  const f = fixture();
  try {
    f.socket.readyState = WebSocket.CLOSED;
    await f.room.webSocketClose(f.socket as unknown as WebSocket, 1006);
    f.clock(start + 20000);
    f.socket.readyState = WebSocket.OPEN;
    await f.alarm();
    assert.equal(f.snapshot().lifecycle!.emptySince, undefined);
    f.clock(start + 301000);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
  } finally {
    f.restore();
  }
});
test('failed storage prevents an uncommitted end broadcast', async () => {
  const f = fixture();
  try {
    f.socket.readyState = WebSocket.CLOSED;
    await f.room.webSocketClose(f.socket as unknown as WebSocket, 1000);
    f.clock(start + 300000);
    f.storage.put = async () => {
      throw new Error('storage unavailable');
    };
    await assert.rejects(f.alarm(), /storage unavailable/);
    assert.equal(f.snapshot().ended, false);
    assert.equal(
      f.sent.filter((message) => message.type === 'room.ended').length,
      0
    );
  } finally {
    f.restore();
  }
});

describe('event rooms', () => {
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

  function fixture(policyStatus = 204) {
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
    const originalFetch = globalThis.fetch;
    const originalNow = Date.now;
    let now = start;
    let reads = 0;
    Date.now = () => now;
    globalThis.fetch = async () => {
      reads++;
      return new Response(null, { status: policyStatus });
    };
    return {
      clock: (next: number) => {
        now = next;
      },
      policyReads: () => reads,
      restore: () => {
        globalThis.fetch = originalFetch;
        Date.now = originalNow;
      },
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

  test('event calls survive the tier duration and an empty-room alarm', async () => {
    const f = fixture();
    try {
      f.clock(start + 60_000);
      await f.instance().alarm();
      assert.equal(f.snapshot().ended, false);
      assert.equal(f.snapshot().budget?.expiresAt, undefined);
      assert.equal(f.policyReads(), 1);
      f.socket.readyState = WebSocket.CLOSED;
      const room = f.instance();
      await room.webSocketClose(f.socket as unknown as WebSocket, 1000);
      f.resetAlarm();
      f.clock(start + 86_400_000);
      await room.alarm();
      assert.equal(f.snapshot().ended, false);
      assert.equal(f.deadline(), null);
      assert.equal(f.policyReads(), 1);
    } finally {
      f.restore();
    }
  });

  for (const stop of ['global', 'per-room'] as const) {
    test(`${stop} stop persists across reload and blocks older tokens`, async () => {
      const f = fixture(410);
      try {
        f.clock(start + 60_001);
        if (stop === 'global') f.env.MEET_EVENT_ROOMS_ENABLED = 'false';
        await f.instance().alarm();
        assert.equal(f.snapshot().eventRoom?.stopped, true);
        assert.equal(f.snapshot().ended, true);
        assert.equal(f.socket.readyState, WebSocket.CLOSED);
        assert.equal(f.policyReads(), stop === 'global' ? 0 : 1);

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
        assert.equal(f.policyReads(), stop === 'global' ? 0 : 1);
      } finally {
        f.restore();
      }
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
});
