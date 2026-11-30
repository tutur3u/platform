import assert from 'node:assert/strict';
import { afterEach, describe, spyOn, test } from 'bun:test';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { observeRoomConnections } from '../../../packages/realtime/src/meet/room-lifecycle';
import { alarmTestToken, BASE_CLOCK } from './room-do-alarm.fixtures';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';
import type { RoomServiceState } from './room-service';

Object.assign(globalThis, { WebSocketRequestResponsePair: class {} });

describe('event call policy lease', () => {
  const token = meetRealtimeTokenPayloadSchema.parse({
    ...alarmTestToken,
    exp: (BASE_CLOCK + 600_000) / 1000,
    limits: { maxParticipants: 100, maxPublishers: 100, maxViewers: 100 },
    roomId: `${alarmTestToken.wsId}:${alarmTestToken.meetingId}`,
    eventRoom: {
      waitingRoom: true,
      allowAnonymousGuests: false,
      recording: false,
      transcription: false,
      mira: false,
      pinnedQr: false,
    },
  });

  const OriginalDate = Date;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.Date = OriginalDate;
    globalThis.fetch = originalFetch;
  });

  const publication = {
    sessionId: 'fixture-sfu-session',
    userId: token.userId,
    trackName: 'audio',
    mid: '0',
  };

  function fixture(policy: () => Promise<Response>, hasPublication = false) {
    let now = BASE_CLOCK;
    let policyReads = 0;
    globalThis.Date = class extends OriginalDate {
      constructor(value?: string | number) {
        super(value ?? now);
      }
      static override now() {
        return now;
      }
    } as unknown as DateConstructor;
    globalThis.fetch = () => {
      policyReads++;
      return policy();
    };
    const initial = admitOrHold(
      {
        ...createMeetRoomSnapshot(),
        tracks: hasPublication ? { audio: publication } : {},
        eventRoom: {
          roomId: token.roomId,
          checkedUntil: BASE_CLOCK + 60_000,
        },
      },
      token,
      new Date().toISOString()
    ).state;
    let snapshot: RoomServiceState = observeRoomConnections(
      initial,
      new Set([token.userId]),
      BASE_CLOCK,
      token
    );
    let deadline: number | null = null;
    const sent: { type: string }[] = [];
    const socket = {
      readyState: WebSocket.OPEN as number,
      deserializeAttachment: () => ({ token }),
      send: (value: string) => sent.push(JSON.parse(value)),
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
        setAlarm: async (value: number) => {
          deadline = value;
        },
      },
      getWebSockets: () => [socket],
      setWebSocketAutoResponse: () => {},
      blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    } as unknown as DurableObjectState;
    const env = {
      MEET_EVENT_ROOMS_ENABLED: 'true',
      MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN: 'https://policy.invalid',
      MEET_REALTIME_TOKEN_SECRET: 'fixture-only',
    } as MeetRoomEnv;
    const instance = () => new MeetRoomDurableObject(state, env);
    const room = instance();
    const request = () =>
      new Request('https://room.invalid/room-state', {
        headers: { 'x-meet-token': JSON.stringify(token) },
      });
    return {
      room,
      instance,
      request,
      socket: socket as unknown as WebSocket,
      sent,
      policyReads: () => policyReads,
      snapshot: () => snapshot,
      deadline: () => deadline,
      advance: (offset: number) => {
        now = BASE_CLOCK + offset;
      },
      alarm: async () => {
        deadline = null;
        await room.alarm();
      },
    };
  }

  test('schedules occupied renewals and coalesces requests at the one-minute boundary', async () => {
    const renewal = Promise.withResolvers<Response>();
    const f = fixture(() => renewal.promise);
    await f.alarm();
    assert.equal(f.deadline(), BASE_CLOCK + 60_000);

    f.advance(59_999);
    assert.equal((await f.room.fetch(f.request())).status, 200);
    assert.equal(f.policyReads(), 0);

    f.advance(60_000);
    const alarm = f.alarm();
    const requests = [f.room.fetch(f.request()), f.room.fetch(f.request())];
    await new Promise<void>((resolve) => setImmediate(resolve));
    const requestsAtBoundary = f.policyReads();
    renewal.resolve(new Response(null, { status: 204 }));
    await alarm;
    const responses = await Promise.all(requests);
    assert.equal(requestsAtBoundary, 1);
    assert.deepEqual(
      responses.map((response) => response.status),
      [200, 200]
    );
    assert.equal(f.deadline(), BASE_CLOCK + 120_000);

    f.advance(119_999);
    assert.equal((await f.room.fetch(f.request())).status, 200);
    assert.equal(f.policyReads(), 1);

    const accountingBefore = f.snapshot().budget?.participantMilliseconds;
    f.advance(120_000);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
    assert.ok(
      (f.snapshot().budget?.participantMilliseconds ?? 0) >
        (accountingBefore ?? 0)
    );
    assert.equal(f.policyReads(), 2);
  });

  test('a transient 503 preserves the call and the next success renews it', async () => {
    let status = 503;
    const f = fixture(async () => new Response(null, { status }));
    f.advance(60_000);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
    assert.equal(f.socket.readyState, WebSocket.OPEN);
    assert.equal(f.deadline(), BASE_CLOCK + 120_000);
    f.advance(119_999);
    for (let i = 0; i < 10; i++)
      assert.equal((await f.room.fetch(f.request())).status, 200);
    assert.equal(f.policyReads(), 1);
    status = 204;
    f.advance(120_000);
    await f.alarm();
    assert.equal(f.snapshot().ended, false);
    assert.equal(f.policyReads(), 2);

    status = 503;
    for (const minute of [3, 4]) {
      f.advance(minute * 60_000);
      await f.alarm();
      assert.equal(f.snapshot().ended, false);
    }
  });

  test('three failures disconnect the call until a fresh policy check succeeds', async () => {
    let status: number | undefined;
    const f = fixture(async () => {
      if (status) return new Response(null, { status });
      throw new TypeError('Policy network error');
    }, true);
    for (const minute of [1, 2]) {
      f.advance(minute * 60_000);
      assert.equal((await f.instance().fetch(f.request())).status, 200);
      assert.equal(f.snapshot().ended, false);
    }
    f.advance(180_000);
    assert.equal((await f.room.fetch(f.request())).status, 410);
    assert.equal(f.policyReads(), 3);
    assert.deepEqual(f.snapshot().budget?.pendingPublications, [publication]);
    assert.ok(f.deadline() !== null);
    assert.equal(f.snapshot().ended, true);
    assert.equal(f.socket.readyState, WebSocket.CLOSED);
    f.advance(240_000);
    assert.equal((await f.instance().fetch(f.request())).status, 410);
    assert.equal(f.policyReads(), 4);
    status = 204;
    f.advance(300_000);
    assert.equal((await f.instance().fetch(f.request())).status, 200);
    assert.equal(f.policyReads(), 5);
    const joiner = { ...token, userId: '138ff399-5724-491b-a0d6-6172eb5628a3' };
    const outcome = admitOrHold(f.snapshot(), joiner, new Date().toISOString());
    assert.ok(outcome.state.presence[joiner.userId]);
    assert.equal(outcome.state.ended, false);
  });

  test('a Web 401 uses the transient grace and logs a warning', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      let status = 401;
      const f = fixture(async () => new Response(null, { status }));
      f.advance(60_000);
      await f.alarm();
      assert.equal(f.snapshot().ended, false);
      assert.equal(f.socket.readyState, WebSocket.OPEN);
      assert.equal(warn.mock.calls.length, 1);

      for (const minute of [2, 3]) {
        f.advance(minute * 60_000);
        await f.alarm();
      }
      assert.equal(f.snapshot().ended, true);
      assert.equal(f.socket.readyState, WebSocket.CLOSED);
      assert.equal(f.snapshot().eventRoom?.stopped, undefined);
      status = 204;
      f.advance(240_000);
      assert.equal((await f.instance().fetch(f.request())).status, 200);
      assert.equal(f.snapshot().ended, false);
    } finally {
      warn.mockRestore();
    }
  });

  test('a Web 410 stops the call permanently', async () => {
    const f = fixture(async () => new Response(null, { status: 410 }));
    f.advance(60_000);
    await f.alarm();
    assert.equal(f.policyReads(), 1);
    assert.equal(f.snapshot().eventRoom?.stopped, true);
    assert.equal(f.socket.readyState, WebSocket.CLOSED);
    f.advance(120_000);
    assert.equal((await f.instance().fetch(f.request())).status, 410);
    assert.equal(f.policyReads(), 1);
  });

  test('a disabled or archived room is refused after temporary shutdown', async () => {
    let status = 503;
    const f = fixture(async () => new Response(null, { status }));
    for (const minute of [1, 2, 3]) {
      f.advance(minute * 60_000);
      await f.alarm();
    }
    status = 410;
    f.advance(240_000);
    assert.equal((await f.instance().fetch(f.request())).status, 410);
    assert.equal(f.policyReads(), 4);
    assert.equal(f.snapshot().eventRoom?.stopped, true);
    assert.equal(f.snapshot().ended, true);
  });

  test('an expired occupied lease closes the call even after a delayed alarm', async () => {
    const f = fixture(async () => new Response(null, { status: 204 }));
    f.advance(60_000);
    await f.alarm();
    f.advance(300_001);
    await f.alarm();
    assert.equal(f.snapshot().ended, true);
    assert.equal(f.socket.readyState, WebSocket.CLOSED);
    assert.equal(f.policyReads(), 1);
    assert.equal((await f.instance().fetch(f.request())).status, 200);
    assert.equal(f.policyReads(), 2);
    assert.equal(f.snapshot().ended, false);
  });

  test('host End for everyone ends the call and disarms its policy renewal', async () => {
    const f = fixture(async () => new Response(null, { status: 204 }));
    await f.room.webSocketMessage(
      f.socket,
      JSON.stringify({ type: 'room.end' })
    );
    assert.equal(f.snapshot().ended, true);
    assert.equal(f.snapshot().eventRoom?.roomId, token.roomId);
    assert.equal(f.socket.readyState, WebSocket.CLOSED);
    assert.ok(f.sent.some((message) => message.type === 'room.ended'));
    f.advance(60_000);
    await f.alarm();
    assert.equal(f.policyReads(), 0);
    assert.equal((await f.instance().fetch(f.request())).status, 200);
    assert.equal(f.policyReads(), 1);
    assert.equal(f.snapshot().ended, true);
  });
});
