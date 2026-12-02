import assert from 'node:assert/strict';
import { test, setSystemTime } from 'bun:test';
import {
  admitOrHold,
  createMeetRoomSnapshot,
} from '../../../packages/realtime/src/meet';
import {
  alice,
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

function fixture(seed: RoomServiceState, env: Partial<MeetRoomEnv> = {}) {
  const values = new Map<string, unknown>([['snapshot', seed]]);
  let deadline: number | null = null;
  const consentConnectedAt = Date.now();
  const socketOf = (id: string) => ({
    readyState: WebSocket.OPEN as number,
    deserializeAttachment: () => ({
      token: { ...tokenOf(id), roomId: 'ws:room' },
      consentConnectedAt,
    }),
    serializeAttachment: () => undefined,
    send: () => undefined,
    close: () => undefined,
  });
  let heartbeat: Date | undefined;
  let observeHeartbeat: (() => void) | undefined;
  const sockets = [socketOf(host), socketOf(alice)];
  const state = {
    storage: {
      get: async (key: string) => values.get(key),
      put: async (key: string, value: unknown) => {
        values.set(key, structuredClone(value));
      },
      getAlarm: async () => deadline,
      setAlarm: async (next: number) => {
        deadline = next;
      },
    },
    setWebSocketAutoResponse: () => undefined,
    getWebSocketAutoResponseTimestamp: () => {
      observeHeartbeat?.();
      return heartbeat;
    },
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    waitUntil: () => undefined,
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
    onHeartbeat(fn: () => void) {
      observeHeartbeat = fn;
    },
    heartbeat(at: number) {
      heartbeat = new Date(at);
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
