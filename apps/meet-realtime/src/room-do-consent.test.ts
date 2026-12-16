import assert from 'node:assert/strict';
import { test, setSystemTime } from 'bun:test';
import {
  admitOrHold,
  createMeetRoomSnapshot,
} from '../../../packages/realtime/src/meet';
import { decideRoomAdmission } from '../../../packages/realtime/src/meet/room-admission';
import {
  alice,
  bob,
  host,
  tokenOf,
  env as selfEnv,
  sessionId,
  streamA,
  selfRoom,
} from '../../../packages/realtime/src/meet/room-self-capture.fixtures';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';
import type { RoomServiceState } from './room-service';

Object.assign(globalThis, { WebSocketRequestResponsePair: class {} });
const secret = 'consent-test-secret';

function fixture(
  seed: RoomServiceState,
  env: Partial<MeetRoomEnv> = {},
  tokenFor = tokenOf
) {
  const values = new Map<string, unknown>([['snapshot', seed]]);
  let deadline: number | null = null;
  let holdWrite: (() => Promise<void>) | undefined;
  const consentConnectedAt = Date.now();
  const frames = new Map<string, string[]>();
  const background: Promise<unknown>[] = [];
  const socketOf = (id: string) => ({
    readyState: WebSocket.OPEN as number,
    deserializeAttachment: () => ({
      token: { ...tokenFor(id), roomId: 'ws:room' },
      consentConnectedAt,
    }),
    serializeAttachment: () => undefined,
    send: (frame: string) => {
      const sent = frames.get(id) ?? [];
      sent.push(frame);
      frames.set(id, sent);
    },
    close: () => undefined,
  });
  let heartbeat: Date | undefined;
  const heartbeatBySocket = new Map<object, Date>();
  let observeHeartbeat: (() => void) | undefined;
  const sockets = [socketOf(host), socketOf(alice)];
  const state = {
    storage: {
      get: async (key: string) => values.get(key),
      put: async (key: string, value: unknown) => {
        const wait = holdWrite;
        holdWrite = undefined;
        await wait?.();
        values.set(key, structuredClone(value));
      },
      getAlarm: async () => deadline,
      setAlarm: async (next: number) => {
        deadline = next;
      },
    },
    setWebSocketAutoResponse: () => undefined,
    getWebSocketAutoResponseTimestamp: (socket: object) => {
      observeHeartbeat?.();
      return heartbeatBySocket.get(socket) ?? heartbeat;
    },
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    waitUntil: (task: Promise<unknown>) => background.push(task),
  } as unknown as DurableObjectState;
  const room = new MeetRoomDurableObject(state, {
    // The per-speaker flag and allowlist for the fixture workspace.
    ...selfEnv,
    MEET_REALTIME_TOKEN_SECRET: secret,
    ...env,
  } as MeetRoomEnv);
  return {
    room,
    sockets,
    frames,
    flushBroadcasts: () => Promise.all(background.splice(0)),
    holdNextWrite() {
      const entered = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      holdWrite = () => {
        entered.resolve();
        return gate.promise;
      };
      return { entered: entered.promise, release: gate.resolve };
    },
    onHeartbeat(fn: () => void) {
      observeHeartbeat = fn;
    },
    heartbeat(at: number, socket?: object) {
      if (socket) heartbeatBySocket.set(socket, new Date(at));
      else heartbeat = new Date(at);
    },
    snapshot: () => values.get('snapshot') as RoomServiceState,
    deadline: () => deadline,
    alarm: async () => {
      deadline = null;
      await room.alarm();
    },
  };
}

const serviceCall = (room: MeetRoomDurableObject, id: string, body: object) =>
  room.fetch(
    new Request('https://meet.test/room-service', {
      method: 'POST',
      headers: {
        'x-meet-token': JSON.stringify({ ...tokenOf(id), roomId: 'ws:room' }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  );

test('a durable room-admin grant permits consent management until revoked', async () => {
  const now = new Date().toISOString();
  const admittedHost = admitOrHold(
    createMeetRoomSnapshot(),
    tokenOf(host),
    now
  );
  const f = fixture(admitOrHold(admittedHost.state, tokenOf(alice), now).state);
  const pending = { action: 'transcript.host.pending' };
  const change = (admin: boolean) =>
    f.room.webSocketMessage(
      f.sockets[0] as unknown as WebSocket,
      JSON.stringify({
        type: 'participant.roomAdmin',
        requestId: admin ? 'grant' : 'revoke',
        userId: alice,
        admin,
      })
    );
  assert.equal((await serviceCall(f.room, alice, pending)).status, 403);
  await change(true);
  assert.deepEqual(f.snapshot().roomAdmins, [alice]);
  const response = await serviceCall(f.room, alice, pending);
  assert.equal(response.status, 200, await response.clone().text());
  const body = (await response.json()) as {
    pending: { participantId: string }[];
  };
  assert.ok(body.pending.length > 0);
  const nudge = {
    action: 'transcript.host.nudge',
    participantId: body.pending[0]!.participantId,
  };
  assert.equal((await serviceCall(f.room, alice, nudge)).status, 200);
  await change(false);
  assert.deepEqual(f.snapshot().roomAdmins, []);
  assert.equal((await serviceCall(f.room, alice, nudge)).status, 403);
});

test('persists an external admin grant and broadcasts both roster changes', async () => {
  const now = new Date().toISOString();
  const initial = admitOrHold(
    createMeetRoomSnapshot(),
    tokenOf(host),
    now
  ).state;
  const external = {
    ...tokenOf(alice),
    admission: 'lobby' as const,
    participantKind: 'guest' as const,
  };
  const waiting = admitOrHold(initial, external, now).state;
  const admitted = decideRoomAdmission(
    waiting,
    { type: 'admission.decide', userId: alice, admit: true },
    tokenOf(host),
    now
  ).state;
  const f = fixture(admitted, {}, (id) =>
    id === alice ? external : tokenOf(id)
  );

  for (const admin of [true, false]) {
    f.frames.clear();
    const requestId = admin ? 'grant-external' : 'revoke-external';
    await f.room.webSocketMessage(
      f.sockets[0] as unknown as WebSocket,
      JSON.stringify({
        type: 'participant.roomAdmin',
        requestId,
        userId: alice,
        admin,
      })
    );
    assert.deepEqual(f.snapshot().roomAdmins, admin ? [alice] : []);
    await f.flushBroadcasts();
    for (const viewer of [host, alice]) {
      const frames = (f.frames.get(viewer) ?? []).map((frame) =>
        JSON.parse(frame)
      );
      const roster = frames.find(
        (frame) => frame.type === 'presence' || frame.type === 'presence.delta'
      );
      assert.ok(roster);
      const person = (roster.presence ?? roster.upserted).find(
        (entry: { userId: string }) => entry.userId === alice
      );
      assert.ok(person);
      assert.equal(person.roomAdmin, admin ? true : undefined);
      const reply = frames.find((frame) => frame.requestId === requestId);
      if (viewer === host) assert.equal(reply?.admin, admin);
      else assert.equal(reply, undefined);
    }
  }
});

test('refuses an in-flight grant from an admin while their demotion commits', async () => {
  const now = new Date().toISOString();
  let state = createMeetRoomSnapshot();
  for (const id of [host, alice, bob])
    state = admitOrHold(state, tokenOf(id), now).state;
  const f = fixture(state);
  const change = (
    socket: number,
    userId: string,
    admin: boolean,
    requestId: string
  ) =>
    f.room.webSocketMessage(
      f.sockets[socket] as unknown as WebSocket,
      JSON.stringify({
        type: 'participant.roomAdmin',
        userId,
        requestId,
        admin,
      })
    );
  await change(0, alice, true, 'grant');
  const held = f.holdNextWrite();
  const demotion = change(0, alice, false, 'demote');
  await held.entered;
  const grant = change(1, bob, true, 'stale-grant');
  held.release();
  await Promise.all([demotion, grant]);
  await f.flushBroadcasts();
  assert.deepEqual(f.snapshot().roomAdmins, []);
  assert.deepEqual(
    f.frames
      .get(alice)
      ?.map((frame) => JSON.parse(frame))
      .find((frame) => frame.requestId === 'stale-grant'),
    { type: 'error', error: 'permission_denied', requestId: 'stale-grant' }
  );
});

test.each(['lapse', 'quiet-renewal', 'boundary'] as const)(
  'preserves room consent authority across %s',
  async (scenario) => {
    const now = Date.now();
    setSystemTime(now);
    try {
      const seed = selfRoom(now);
      const { selfCapture: _self, ...room } = seed;
      // Room capture counts each Allow only under a room Mira on given with
      // the room-capture notice.
      const choices = Object.fromEntries(
        Object.entries(seed.miraRoom!.choices).map(([id, choice]) => [
          id,
          { ...choice, noticeMode: 'room' as const },
        ])
      );
      const f = fixture({
        ...room,
        miraRoom: { ...seed.miraRoom!, choices },
        selfCapture: { ...seed.selfCapture!, mode: 'room', session: undefined },
        transcriptConsent: {
          ...seed.transcriptConsent!,
          active: { sessionId, accountId: host, since: now },
        },
      });
      const read = (captureRevision?: number) =>
        serviceCall(f.room, host, {
          action: 'transcript.consent.read',
          accounts: [host],
          sessionId,
          captureRevision,
        }).then(
          (r) =>
            r.json() as Promise<{
              captureGrant?: { revision: number };
              sourcesAllowed: boolean;
            }>
        );
      const first = await read();
      assert.ok(first.captureGrant);
      if (scenario === 'quiet-renewal') {
        setSystemTime(now + 60_000);
        f.heartbeat(now + 60_000);
        assert.equal(
          (await read()).captureGrant?.revision,
          first.captureGrant.revision
        );
        setSystemTime(now + 120_000);
        f.heartbeat(now + 120_000);
        assert.equal(
          (await read(first.captureGrant.revision)).sourcesAllowed,
          true
        );
        return;
      }
      if (scenario === 'boundary') {
        setSystemTime(now + 89_999);
        let reads = 0;
        f.onHeartbeat(() => {
          if (++reads === 2) setSystemTime(now + 90_000);
        });
        const atBoundary = await read(first.captureGrant.revision);
        assert.equal(atBoundary.sourcesAllowed, true);
        assert.equal(
          atBoundary.captureGrant?.revision,
          first.captureGrant.revision
        );
        return;
      }
      setSystemTime(now + 91_000);
      f.heartbeat(now + 91_000);
      const renewed = await read(first.captureGrant.revision);
      assert.ok(renewed.captureGrant);
      assert.ok(renewed.captureGrant.revision > first.captureGrant.revision);
      assert.equal(renewed.sourcesAllowed, false);
    } finally {
      setSystemTime();
    }
  }
);

test('room capture preserves an admitted open-socket decline until disconnect', async () => {
  const now = Date.now();
  setSystemTime(now);
  try {
    const seed = selfRoom(now);
    const consent = seed.transcriptConsent!;
    const f = fixture({
      ...seed,
      miraRoom: {
        ...seed.miraRoom!,
        choices: {
          ...seed.miraRoom!.choices,
          [host]: { ...seed.miraRoom!.choices[host]!, noticeMode: 'room' },
        },
      },
      selfCapture: { ...seed.selfCapture!, mode: 'room', session: undefined },
      transcriptConsent: {
        ...consent,
        choices: {
          ...consent.choices,
          [alice]: { ...consent.choices[alice]!, choice: 'decline' },
        },
        active: { sessionId, accountId: host, since: now },
      },
    });
    const read = async () =>
      (
        await serviceCall(f.room, host, { action: 'transcript.consent.read' })
      ).json() as Promise<{
        captureGrant?: { revision: number };
        fence: { ready: boolean; declined: number };
      }>;
    f.heartbeat(now + 1, f.sockets[1]);
    const fresh = await read();
    assert.equal(fresh.fence.declined, 1);
    assert.equal(fresh.captureGrant, undefined);
    setSystemTime(now + 90_001);
    f.heartbeat(now + 90_001, f.sockets[0]);
    const stale = await read();
    assert.equal(stale.fence.ready, false);
    assert.equal(stale.fence.declined, 1);
    assert.equal(stale.captureGrant, undefined);
    f.sockets[1]!.readyState = WebSocket.CLOSED;
    const closed = await read();
    assert.equal(closed.fence.ready, true);
    assert.equal(closed.fence.declined, 0);
    assert.ok(closed.captureGrant);
  } finally {
    setSystemTime();
  }
});

test('a Decline closed by Start keeps its open-socket veto after the lease ages', async () => {
  const now = Date.now();
  setSystemTime(now);
  try {
    const seed = selfRoom(now);
    const consent = seed.transcriptConsent!;
    const f = fixture({
      ...seed,
      miraRoom: {
        ...seed.miraRoom!,
        choices: {
          ...seed.miraRoom!.choices,
          [host]: { ...seed.miraRoom!.choices[host]!, noticeMode: 'room' },
        },
      },
      selfCapture: { ...seed.selfCapture!, mode: 'room', session: undefined },
      transcriptConsent: {
        ...consent,
        choices: {
          ...consent.choices,
          [alice]: {
            ...consent.choices[alice]!,
            choice: 'decline',
            closedAt: now,
          },
        },
        active: { sessionId, accountId: host, since: now, scoped: true },
      },
    });
    const read = async () =>
      (
        await serviceCall(f.room, host, { action: 'transcript.consent.read' })
      ).json() as Promise<{
        captureGrant?: { revision: number };
        fence: { ready: boolean; pending: number };
      }>;
    setSystemTime(now + 90_001);
    f.heartbeat(now + 90_001, f.sockets[0]);
    const stale = await read();
    assert.equal(stale.fence.ready, false);
    assert.equal(stale.fence.pending, 1);
    assert.equal(stale.captureGrant, undefined);
    f.sockets[1]!.readyState = WebSocket.CLOSED;
    const closed = await read();
    assert.equal(closed.fence.ready, true);
    assert.ok(closed.captureGrant);
  } finally {
    setSystemTime();
  }
});

for (const retry of [false, true]) {
  test(`an expired lease compensates a self stream commit (retry: ${retry})`, async () => {
    const now = Date.now();
    setSystemTime(now);
    try {
      const f = fixture(selfRoom(now));
      const begun = await serviceCall(f.room, alice, {
        action: 'transcription.self.openBegin',
        sessionId,
      });
      const { epoch } = (await begun.json()) as { epoch?: number };
      assert.equal(typeof epoch, 'number');
      const commit = () =>
        serviceCall(f.room, alice, {
          action: 'transcription.self.openCommit',
          sessionId,
          epoch,
          revision: 1,
          streamId: streamA,
        }).then(
          (r) =>
            r.json() as Promise<{
              committed: boolean;
              pending?: { kind: string }[];
            }>
        );
      if (retry) assert.equal((await commit()).committed, true);
      setSystemTime(now + 90_000);
      const expired = await commit();
      assert.equal(expired.committed, false);
      assert.ok(expired.pending?.some((entry) => entry.kind === 'close'));
    } finally {
      setSystemTime();
    }
  });
}

test('a heartbeat ahead of the clock never authorizes room capture without a lease', async () => {
  const now = Date.now();
  setSystemTime(now);
  try {
    const seed = selfRoom(now);
    const { selfCapture: _self, ...room } = seed;
    const choices = Object.fromEntries(
      Object.entries(seed.miraRoom!.choices).map(([id, choice]) => [
        id,
        { ...choice, noticeMode: 'room' as const },
      ])
    );
    const f = fixture({
      ...room,
      miraRoom: { ...seed.miraRoom!, choices },
      selfCapture: { ...seed.selfCapture!, mode: 'room', session: undefined },
      transcriptConsent: {
        ...seed.transcriptConsent!,
        active: { sessionId, accountId: host, since: now },
      },
    });
    const read = (captureRevision?: number) =>
      serviceCall(f.room, host, {
        action: 'transcript.consent.read',
        accounts: [host],
        sessionId,
        captureRevision,
      }).then(
        (r) =>
          r.json() as Promise<{
            captureGrant?: { revision: number };
            sourcesAllowed: boolean;
          }>
      );
    const first = await read();
    assert.ok(first.captureGrant);
    // Every connection lease has expired; only future heartbeats remain.
    setSystemTime(now + 91_000);
    f.heartbeat(now + 92_000);
    const ahead = await read(first.captureGrant.revision);
    assert.equal(ahead.captureGrant, undefined);
    assert.equal(ahead.sourcesAllowed, false);
  } finally {
    setSystemTime();
  }
});
