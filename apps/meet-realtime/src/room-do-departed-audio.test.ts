import assert from 'node:assert/strict';
import { afterEach, beforeEach, setSystemTime, test } from 'bun:test';
import {
  alice,
  bob,
  env as selfEnv,
  host,
  selfRoom,
  sessionId,
  tokenOf,
} from '../../../packages/realtime/src/meet/room-self-capture.fixtures';
import { rearmStoppedMediaCleanup } from '../../../packages/realtime/src/meet/room-cleanup';
import { CloudflareSfuError } from '../../../packages/realtime/src/meet/sfu';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';
import type { RoomServiceState } from './room-service';

/**
 * Audio left by a departed connection pauses the room transcript until the SFU
 * confirms it is closed. Closing it must not decide who is in the room: the
 * roster does, and every admitted account's Allow still gates capture.
 */
const NOW = Date.parse('2026-12-07T12:00:00Z');
const originalResponse = globalThis.Response;
const originalPair = (globalThis as { WebSocketPair?: unknown }).WebSocketPair;
const originalWarn = console.warn;
const originalError = console.error;
let clock = NOW;
let joining: object | undefined;

const at = (ms: number) => {
  clock = ms;
  setSystemTime(ms);
};

beforeEach(() => {
  at(NOW);
  console.warn = () => {};
  console.error = () => {};
  Object.assign(globalThis, {
    WebSocketRequestResponsePair: class {},
    Response: class extends originalResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init?.status === 101 ? { ...init, status: 200 } : init);
      }
    },
    WebSocketPair: class {
      0 = {};
      1 = joining;
    },
  });
});
afterEach(() => {
  setSystemTime();
  console.warn = originalWarn;
  console.error = originalError;
  Object.assign(globalThis, {
    Response: originalResponse,
    WebSocketPair: originalPair,
  });
});

const sfuError = (status: number, errorCode: string) =>
  new CloudflareSfuError(
    `cloudflare_sfu_request_failed:${status} {"errorCode":"${errorCode}"}`,
    status,
    errorCode
  );
const gone = () => sfuError(410, 'session_error');

const audio = (userId: string) => ({
  sessionId: `sfu-${userId}`,
  userId,
  trackName: 'audio',
  kind: 'audio' as const,
  mid: '0',
});
type Choice = 'allow' | 'decline' | 'undecided';

/** Host, Alice and Bob in room capture with a running transcript. */
function seed(options: {
  choices?: Record<string, Choice>;
  publishing?: string[];
  retiring?: string[];
}): RoomServiceState {
  const base = selfRoom(NOW);
  const consent = base.transcriptConsent!;
  const choices = { ...consent.choices };
  for (const [id, choice] of Object.entries(options.choices ?? {}))
    if (choice === 'undecided') delete choices[id];
    else choices[id] = { ...choices[id]!, choice };
  return {
    ...base,
    miraRoom: {
      ...base.miraRoom!,
      choices: Object.fromEntries(
        Object.entries(base.miraRoom!.choices).map(([id, value]) => [
          id,
          { ...value, noticeMode: 'room' as const },
        ])
      ),
    },
    selfCapture: { ...base.selfCapture!, mode: 'room', session: undefined },
    transcriptConsent: {
      ...consent,
      choices,
      active: { sessionId, accountId: host, since: NOW },
    },
    tracks: Object.fromEntries(
      (options.publishing ?? []).map((id) => [`${id}:audio`, audio(id)])
    ),
    budget: {
      // Outlasts the hours the retry backoff takes in these tests.
      expiresAt: NOW + 24 * 3_600_000,
      accountedAt: NOW,
      participantMilliseconds: 0,
      maxPublishers: 10,
      maxViewers: 10,
      pendingPublications: (options.retiring ?? []).map((id) => ({
        ...audio(id),
        sessionId: `old-${id}`,
      })),
      nextCleanupAt: 0,
    },
  } as RoomServiceState;
}

function room(state: RoomServiceState, extraEnv: Partial<MeetRoomEnv> = {}) {
  const values = new Map<string, unknown>([['snapshot', state]]);
  let alarm: number | null = null;
  let failure: () => Error = gone;
  let closes = 0;
  const sockets: WebSocket[] = [];
  const socketOf = (id: string) => {
    let attachment: unknown = {
      token: { ...tokenOf(id), roomId: 'ws:room' },
      consentConnectedAt: clock,
    };
    return {
      id,
      readyState: WebSocket.OPEN as number,
      send: () => undefined,
      close: () => undefined,
      serializeAttachment: (value: unknown) => {
        attachment = value;
      },
      deserializeAttachment: () => attachment,
    } as unknown as WebSocket & { id: string };
  };
  for (const id of [host, alice, bob]) sockets.push(socketOf(id));
  const object = new MeetRoomDurableObject(
    {
      storage: {
        get: async (key: string) => values.get(key),
        put: async (key: string, value: unknown) => {
          values.set(key, structuredClone(value));
        },
        getAlarm: async () => alarm,
        setAlarm: async (next: number) => {
          alarm = next;
        },
      },
      setWebSocketAutoResponse: () => undefined,
      // Every open socket answers its heartbeat now.
      getWebSocketAutoResponseTimestamp: () => new Date(clock),
      getWebSockets: () => sockets,
      acceptWebSocket: (socket: WebSocket) => {
        sockets.push(socket);
      },
      blockConcurrencyWhile: (run: () => Promise<void>) => run(),
      waitUntil: () => undefined,
    } as unknown as DurableObjectState,
    {
      ...selfEnv,
      MEET_REALTIME_TOKEN_SECRET: 'secret',
      ...extraEnv,
    } as MeetRoomEnv
  );
  (object as unknown as { sfuClient: () => unknown }).sfuClient = () => ({
    closeTracks: async () => {
      closes++;
      throw failure();
    },
    getSession: async () => {
      throw failure();
    },
  });
  const call = async (body: object) => {
    const response = await object.fetch(
      new Request('https://meet.test/room-service', {
        method: 'POST',
        headers: {
          'x-meet-token': JSON.stringify({
            ...tokenOf(host),
            roomId: 'ws:room',
          }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    );
    return response.json();
  };
  return {
    closes: () => closes,
    failWith(next: () => Error) {
      failure = next;
    },
    snapshot: () => values.get('snapshot') as RoomServiceState,
    read: (captureRevision?: number) =>
      call({
        action: 'transcript.consent.read',
        accounts: [host],
        sessionId,
        captureRevision,
      }) as Promise<{
        captureGrant?: { revision: number };
        captureRevision: number;
        sourcesAllowed: boolean;
        fence: {
          ready: boolean;
          pending: number;
          admitted: number;
          blockedReason?: string;
        };
      }>,
    /** Closes the account's socket the way a person leaving does. */
    async leave(id: string) {
      const index = sockets.findIndex(
        (socket) => (socket as WebSocket & { id: string }).id === id
      );
      const [socket] = sockets.splice(index, 1);
      await object.webSocketClose(socket!, 1000);
    },
    /** True while the room alarm is set to run within the presence sweep. */
    cleanupDue: () => alarm !== null && alarm <= clock + 10_000,
    async join(id: string, extra: Record<string, unknown> = {}) {
      const socket = socketOf(id);
      joining = socket;
      await object.fetch(
        new Request('https://meet.test/realtime', {
          headers: {
            'x-meet-token': JSON.stringify({
              ...tokenOf(id, extra),
              roomId: 'ws:room',
            }),
            Upgrade: 'websocket',
          },
        })
      );
    },
    /** Runs the room alarm `after` milliseconds from now. */
    async sweep(after = 0) {
      at(clock + after);
      alarm = null;
      await object.alarm();
    },
    async exhaust() {
      for (let round = 0; round < 12; round++) {
        const budget = this.snapshot().budget;
        if (budget?.cleanupStopped) return;
        // Follow the backoff, so the attempt limit is what stops it.
        await this.sweep(Math.max(0, (budget?.nextCleanupAt ?? 0) - clock));
      }
      assert.fail('cleanup never stopped');
    },
  };
}

test('a 410 on a still-admitted undecided account never resumes capture', async () => {
  const f = room(
    seed({ choices: { [alice]: 'undecided' }, retiring: [alice] })
  );
  await f.sweep();
  assert.deepEqual(f.snapshot().budget?.pendingPublications, []);
  assert.ok(f.snapshot().presence[alice]);
  const view = await f.read();
  assert.equal(view.fence.admitted, 3);
  assert.equal(view.fence.pending, 1);
  assert.equal(view.fence.ready, false);
  assert.equal(view.captureGrant, undefined);
  assert.equal(view.sourcesAllowed, false);
});

test('an allower leaving keeps capture paused while someone is undecided', async () => {
  const f = room(
    seed({ choices: { [alice]: 'undecided' }, publishing: [bob] })
  );
  await f.leave(bob);
  await f.sweep();
  assert.deepEqual(f.snapshot().budget?.pendingPublications, []);
  const view = await f.read();
  assert.equal(view.fence.admitted, 2);
  assert.equal(view.fence.ready, false);
  assert.equal(view.captureGrant, undefined);
});

test('capture resumes under a new revision once the non-consenter has left', async () => {
  const f = room(seed({ choices: { [bob]: 'decline' }, publishing: [bob] }));
  const before = await f.read();
  assert.equal(before.captureGrant, undefined);
  await f.leave(bob);
  const closing = await f.read();
  assert.equal(closing.fence.pending, 0);
  assert.equal(closing.fence.ready, false);
  assert.equal(closing.captureGrant, undefined);
  await f.sweep();
  const resumed = await f.read();
  assert.equal(resumed.fence.ready, true);
  assert.ok(resumed.captureGrant);
  assert.ok(resumed.captureGrant.revision > before.captureRevision);
  assert.ok(resumed.captureGrant.revision > closing.captureRevision);
  assert.equal((await f.read(closing.captureRevision)).sourcesAllowed, false);
});

test('a grant from before a departure is not honoured after it', async () => {
  const f = room(seed({ publishing: [bob] }));
  const before = await f.read();
  assert.ok(before.captureGrant);
  await f.leave(bob);
  await f.sweep();
  const resumed = await f.read(before.captureGrant.revision);
  assert.ok(resumed.captureGrant);
  assert.ok(resumed.captureGrant.revision > before.captureGrant.revision);
  assert.equal(resumed.sourcesAllowed, false);
});

for (const choice of ['undecided', 'decline'] as const)
  test(`a rejoiner who is ${choice} pauses capture again`, async () => {
    const f = room(seed({ choices: { [bob]: choice }, publishing: [bob] }));
    await f.leave(bob);
    await f.sweep();
    assert.ok((await f.read()).captureGrant);
    await f.join(bob);
    const view = await f.read();
    assert.equal(view.fence.admitted, 3);
    assert.equal(view.fence.pending, 1);
    assert.equal(view.captureGrant, undefined);
  });

for (const [name, error] of [
  ['410 with another code', () => sfuError(410, 'internal_error')],
  ['404 session_error', () => sfuError(404, 'session_error')],
  ['425 session_error', () => sfuError(425, 'session_error')],
  ['401', () => sfuError(401, 'unauthorized')],
  ['503', () => sfuError(503, 'session_error')],
  ['timeout', () => new Error('timed out')],
] as const)
  test(`a close failing with ${name} stays fail-closed`, async () => {
    const f = room(seed({ publishing: [bob] }));
    f.failWith(error);
    await f.leave(bob);
    await f.sweep();
    assert.equal(f.snapshot().budget?.pendingPublications?.length, 1);
    const view = await f.read();
    assert.equal(view.fence.ready, false);
    assert.equal(view.captureGrant, undefined);
  });

test('a stopped cleanup is retried by the next leave and capture resumes', async () => {
  const f = room(seed({ publishing: [bob] }));
  f.failWith(() => sfuError(503, 'internal_error'));
  await f.leave(bob);
  await f.exhaust();
  assert.equal((await f.read()).fence.blockedReason, 'retirement_timeout');
  f.failWith(gone);
  at(clock + 61_000);
  await f.leave(alice);
  assert.ok(f.cleanupDue());
  await f.sweep();
  assert.deepEqual(f.snapshot().budget?.pendingPublications, []);
  assert.ok((await f.read()).captureGrant);
});

test('a rejoin retries a stopped cleanup once, then the cooldown holds', async () => {
  const f = room(seed({ publishing: [bob] }));
  f.failWith(() => sfuError(503, 'internal_error'));
  await f.leave(bob);
  await f.exhaust();
  const spent = f.closes();

  at(clock + 30_000);
  await f.leave(alice);
  assert.equal(f.snapshot().budget?.cleanupStopped, true);

  at(clock + 31_000);
  await f.join(alice);
  assert.ok(f.cleanupDue());
  await f.sweep();
  assert.equal(f.closes(), spent + 1);
  assert.equal(f.snapshot().budget?.cleanupStopped, true);

  await f.leave(alice);
  await f.join(alice);
  await f.sweep();
  assert.equal(f.closes(), spent + 1);
  assert.equal((await f.read()).fence.ready, false);
});

test('a host who reloads is paused until the old audio closes, then gets a new revision', async () => {
  const f = room(seed({ publishing: [host] }));
  const before = await f.read();
  assert.ok(before.captureGrant);
  await f.leave(host);
  await f.join(host);
  const paused = await f.read(before.captureGrant.revision);
  assert.equal(paused.fence.pending, 0);
  assert.equal(paused.fence.ready, false);
  assert.equal(paused.captureGrant, undefined);
  assert.equal(paused.sourcesAllowed, false);
  await f.sweep();
  const resumed = await f.read(before.captureGrant.revision);
  assert.ok(resumed.captureGrant);
  assert.ok(resumed.captureGrant.revision > before.captureGrant.revision);
  assert.equal(resumed.sourcesAllowed, false);
  assert.equal(
    (await f.read(resumed.captureGrant.revision)).sourcesAllowed,
    true
  );
});

const stoppedRoom = async (env: Partial<MeetRoomEnv> = {}) => {
  const state = seed({});
  state.budget = {
    ...state.budget!,
    pendingPublications: [audio(bob)],
    cleanupAttempts: 8,
    cleanupStopped: true,
    cleanupStoppedAt: NOW - 120_000,
    nextCleanupAt: undefined,
  };
  return room(state, env);
};

test('the cleanup stop fence keeps a stopped cleanup stopped', async () => {
  const f = await stoppedRoom({ MEET_MEDIA_CLEANUP_DISABLED: 'true' });
  await f.leave(alice);
  await f.join(alice);
  assert.equal(f.snapshot().budget?.cleanupStopped, true);
  assert.equal((await f.read()).fence.blockedReason, 'retirement_timeout');
  assert.equal(f.closes(), 0);
});

test('a join the room does not admit retries nothing', async () => {
  const f = await stoppedRoom();
  await f.join('00000000-0000-4000-8000-0000000000e9', {
    admission: 'lobby',
    participantKind: 'guest',
  });
  assert.equal(f.snapshot().budget?.cleanupStopped, true);
});

test('an ended room never retries a stopped cleanup', () => {
  const state = {
    ...seed({}),
    ended: true,
  };
  state.budget = {
    ...state.budget!,
    pendingPublications: [audio(bob)],
    cleanupStopped: true,
    cleanupStoppedAt: NOW - 120_000,
  };
  assert.equal(rearmStoppedMediaCleanup(state, NOW), state);
});
