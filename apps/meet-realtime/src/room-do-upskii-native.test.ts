import assert from 'node:assert/strict';
import { test } from 'bun:test';
import {
  createMeetPresence,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';
import type { RoomServiceState } from './room-service';

Object.assign(globalThis, { WebSocketRequestResponsePair: class {} });

test('native Upskii reads and notices avoid snapshot writes and ending clears the durable budget', async () => {
  const now = new Date().toISOString();
  const meetingId = crypto.randomUUID();
  const wsId = crypto.randomUUID();
  const presentationKey = crypto.randomUUID();
  const participant = (role: 'host' | 'speaker') => {
    const userId = crypto.randomUUID();
    return meetRealtimeTokenPayloadSchema.parse({
      userId,
      accountId: userId,
      role,
      admission: 'open',
      exp: Math.floor(Date.now() / 1000) + 600,
      meetingId,
      wsId,
      roomId: 'ws:native-upskii',
      scopes: [...getMeetRealtimeScopesForRole(role), 'meet:server'],
    });
  };
  const host = participant('host');
  const learner = participant('speaker');
  const observer = participant('speaker');
  const socketFor = (token: MeetRealtimeTokenPayload) => {
    const notices: string[] = [];
    const socket = {
      readyState: WebSocket.OPEN,
      deserializeAttachment: () => ({ token }),
      serializeAttachment: () => undefined,
      close: () => undefined,
      send: (frame: string) => {
        const message = JSON.parse(frame);
        if (message.type === 'upskii.native.changed')
          notices.push(message.reason);
      },
    } as unknown as WebSocket;
    return { socket, notices };
  };
  const hostSocket = socketFor(host);
  const learnerSocket = socketFor(learner);
  const observerSocket = socketFor(observer);
  let snapshot: RoomServiceState = {
    ...createMeetRoomSnapshot(),
    presence: Object.fromEntries(
      [host, learner, observer].map((token) => [
        token.userId,
        createMeetPresence(token, now),
      ])
    ),
    upskiiPresentation: {
      item: {
        id: 'assessment-1',
        kind: 'assessment',
        title: 'Practice',
        url: 'https://app.upskii.com',
      },
      presenterId: host.userId,
      instanceId: presentationKey,
      startedAt: now,
      revision: 1,
    },
  };
  let writes = 0;
  const state = {
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    setWebSocketAutoResponse: () => undefined,
    getWebSockets: () => [
      hostSocket.socket,
      learnerSocket.socket,
      observerSocket.socket,
    ],
    waitUntil: () => undefined,
    storage: {
      get: async (key: string) => (key === 'snapshot' ? snapshot : undefined),
      put: async (key: string, value: RoomServiceState) => {
        if (key !== 'snapshot') return;
        snapshot = structuredClone(value);
        writes++;
      },
      delete: async () => undefined,
      getAlarm: async () => null,
      setAlarm: async () => undefined,
    },
  } as unknown as DurableObjectState;
  const room = new MeetRoomDurableObject(state, {} as MeetRoomEnv);
  const call = (token: MeetRealtimeTokenPayload, body: object) =>
    room.fetch(
      new Request('https://meet.test/room-service', {
        method: 'POST',
        headers: {
          'x-meet-token': JSON.stringify(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...body, presentationKey }),
      })
    );
  const context = (operation: string) => ({
    action: 'upskii.native.context',
    operation,
  });
  const notify = { action: 'upskii.native.notify' };

  assert.equal((await call(learner, context('start'))).status, 200);
  assert.equal(snapshot.upskiiNativeMutationBudget?.start?.count, 1);
  const writesAfterStart = writes;

  for (let index = 0; index < 24; index++) {
    assert.equal((await call(learner, context('state'))).status, 200);
  }
  assert.equal((await call(learner, context('state'))).status, 429);
  assert.equal((await call(learner, context('recheck'))).status, 200);
  assert.equal((await call(learner, notify)).status, 200);
  const approval = { ...notify, approvedAccountId: learner.accountId };
  assert.equal((await call(learner, approval)).status, 403);
  assert.equal((await call(host, approval)).status, 200);
  assert.deepEqual(hostSocket.notices, ['join_requested', 'updated']);
  assert.deepEqual(learnerSocket.notices, ['join_approved']);
  assert.deepEqual(observerSocket.notices, []);
  assert.equal(writes, writesAfterStart);

  await room.webSocketMessage(
    hostSocket.socket,
    JSON.stringify({ type: 'room.end' })
  );
  assert.equal(snapshot.ended, true);
  assert.equal(snapshot.upskiiNativeMutationBudget, undefined);
  assert.equal((await call(learner, context('recheck'))).status, 403);
  assert.equal((await call(learner, notify)).status, 403);
});
