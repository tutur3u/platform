import assert from 'node:assert/strict';
import { test } from 'bun:test';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { MIRA_PRIVATE_NOTICE_VERSION } from '../../../packages/realtime/src/meet/room-mira-private';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';
import type { RoomServiceState } from './room-service';

const token = meetRealtimeTokenPayloadSchema.parse({
  exp: Math.floor(Date.now() / 1000) + 600,
  limits: {},
  meetingApp: 'meet',
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  mode: 'call',
  role: 'host',
  roomId: 'workspace:meeting',
  scopes: getMeetRealtimeScopesForRole('host'),
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
});
globalThis.WebSocketRequestResponsePair =
  class {} as typeof WebSocketRequestResponsePair;
function fixture() {
  const snapshot = admitOrHold(
    createMeetRoomSnapshot(),
    token,
    new Date().toISOString()
  ).state;
  const values = new Map<string, unknown>([['snapshot', snapshot]]);
  const storage = {
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
    getAlarm: async () => null,
    setAlarm: async (_deadline: number) => {},
  };
  const state = {
    storage,
    setWebSocketAutoResponse: () => {},
    getWebSockets: () => [],
    waitUntil: () => {},
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
  } as unknown as DurableObjectState;
  const room = new MeetRoomDurableObject(state, {} as MeetRoomEnv);
  const socket = {
    deserializeAttachment: () => ({ token }),
  } as unknown as WebSocket;
  return { room, socket, values, storage, state };
}

test('a restored conflicting attachment cannot request the presence snapshot', async () => {
  const { room } = fixture();
  const messages: Array<{ type: string }> = [];
  const oldSocket = {
    deserializeAttachment: () => ({
      token: { ...token, meetingApp: 'parley' },
    }),
    send: (wire: string) => messages.push(JSON.parse(wire)),
  } as unknown as WebSocket;
  await room.webSocketMessage(
    oldSocket,
    JSON.stringify({ type: 'presence.resync' })
  );
  assert.deepEqual(messages, [{ error: 'unauthenticated', type: 'error' }]);
});

test('a conflicting first attachment does not suppress another socket’s presence update', async () => {
  const { room, state } = fixture();
  const pending: Promise<unknown>[] = [];
  state.waitUntil = (task) => {
    pending.push(task);
  };
  const messages: Array<{ type: string }> = [];
  const conflicting = {
    readyState: WebSocket.OPEN,
    deserializeAttachment: () => ({
      token: { ...token, meetingApp: 'parley' },
    }),
    send: () => {},
  } as unknown as WebSocket;
  const admitted = {
    readyState: WebSocket.OPEN,
    deserializeAttachment: () => ({ token }),
    send: (wire: string) => messages.push(JSON.parse(wire)),
  } as unknown as WebSocket;
  state.getWebSockets = () => [conflicting, admitted];
  await room.webSocketMessage(
    admitted,
    JSON.stringify({
      type: 'presence.update',
      media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
    })
  );
  await Promise.all(pending);
  assert(messages.some((message) => message.type === 'presence'));
});

test('restores an alarm and replays track closure from the persisted cleanup queue', async () => {
  const { room, values, state, storage } = fixture();
  const saved = values.get('snapshot') as RoomServiceState;
  assert(saved.budget);
  saved.budget.pendingPublications = [
    {
      sessionId: 'legacy-session',
      mid: '0',
      userId: token.userId,
      trackName: 'legacy-camera',
    },
    {
      sessionId: 'live-session',
      mid: '0',
      userId: token.userId,
      trackName: 'current-camera',
    },
  ];
  saved.tracks.current = {
    sessionId: 'live-session',
    mid: '1',
    userId: token.userId,
    trackName: 'current-camera',
  };
  const deadlines: number[] = [];
  storage.setAlarm = async (deadline) => {
    deadlines.push(deadline);
  };
  const messages: Array<{
    type: string;
    tracks?: Array<{ trackName?: string }>;
  }> = [];
  const active = {
    readyState: WebSocket.OPEN,
    deserializeAttachment: () => ({ token }),
    send: (wire: string) => messages.push(JSON.parse(wire)),
  } as unknown as WebSocket;
  state.getWebSockets = () => [active];
  await room.webSocketMessage(
    active,
    JSON.stringify({ type: 'presence.resync' })
  );
  assert.equal(deadlines.length, 1);
  assert.deepEqual(
    messages
      .filter((message) => message.type === 'track.closed')
      .flatMap((message) => message.tracks ?? [])
      .map((track) => track.trackName),
    ['legacy-camera']
  );
});

for (const bulk of [false, true]) {
  test(`restores a signed viewer before ${bulk ? 'bulk' : 'single'} lobby approval`, async () => {
    const { room, values, state } = fixture();
    const initial = values.get('snapshot') as RoomServiceState;
    const viewer = meetRealtimeTokenPayloadSchema.parse({
      ...token,
      admission: 'lobby',
      role: 'viewer',
      scopes: getMeetRealtimeScopesForRole('viewer'),
      userId: '4b320da6-6c8a-43fe-b1bf-09fbe77303f9',
    });
    const held = admitOrHold(initial, viewer, new Date().toISOString()).state;
    const waiting = held.waiting[viewer.userId];
    assert(waiting);
    held.waiting[viewer.userId] = { ...waiting, role: undefined };
    values.set('snapshot', held);
    const connect = (identity: typeof token) =>
      ({
        readyState: WebSocket.OPEN,
        deserializeAttachment: () => ({ token: identity }),
        send: () => {},
      }) as unknown as WebSocket;
    const hostSocket = connect(token);
    state.getWebSockets = () => [hostSocket, connect(viewer)];
    const control = bulk
      ? { type: 'admission.decideAll', admit: true }
      : { type: 'admission.decide', admit: true, userId: viewer.userId };
    await room.webSocketMessage(hostSocket, JSON.stringify(control));
    const restored = values.get('snapshot') as RoomServiceState;
    assert.equal(restored.presence[viewer.userId]?.role, 'viewer');
    assert.equal(restored.approved?.[viewer.userId]?.classMediaRole, 'viewer');
  });
}

test('a failed expiry write never broadcasts an uncommitted participant release', async () => {
  const { room, values, storage } = fixture();
  const snapshot = values.get('snapshot') as ReturnType<
    typeof createMeetRoomSnapshot
  >;
  snapshot.presence[token.userId]!.lastSeenAt = '2020-01-01T00:00:00Z';
  const sent: unknown[] = [];
  const observer = room as unknown as {
    broadcast: (messages: unknown[]) => void;
  };
  observer.broadcast = (messages) => {
    sent.push(...messages);
  };
  storage.put = async () => {
    throw new Error('storage unavailable');
  };
  await assert.rejects(room.alarm(), /storage unavailable/);
  assert.deepEqual(sent, []);
});
test('unexpected close retains media presence until its grace expires', async () => {
  const { room, socket, values } = fixture();
  await room.webSocketClose(socket, 1006);
  const saved = values.get('snapshot') as ReturnType<
    typeof createMeetRoomSnapshot
  >;
  assert.ok(saved.presence[token.userId]);
  // An empty socket set must not crash the sweep or cancel future expiration.
  await room.alarm();
  assert.ok((values.get('snapshot') as typeof saved).presence[token.userId]);
});
test('intentional leave immediately retires presence', async () => {
  const { room, socket, values } = fixture();
  await room.webSocketClose(socket, 1000);
  const saved = values.get('snapshot') as ReturnType<
    typeof createMeetRoomSnapshot
  >;
  assert.equal(saved.presence[token.userId], undefined);
  await room.webSocketClose(socket, 1000);
  assert.equal(
    values.get('snapshot'),
    saved,
    'a duplicate close does not write or broadcast another release'
  );
});
test('messages marked unsaved never enter durable snapshots', async () => {
  const { room, socket, values } = fixture();
  const snapshot = values.get('snapshot') as ReturnType<
    typeof createMeetRoomSnapshot
  >;
  snapshot.chat = [
    {
      type: 'chat.message',
      id: 'private',
      userId: token.userId,
      displayName: 'Host',
      body: 'Transient',
      createdAt: new Date().toISOString(),
      retained: false,
    },
  ];
  await room.webSocketClose(socket, 1006);
  assert.deepEqual((values.get('snapshot') as typeof snapshot).chat, []);
});

test('an idle connected room schedules only its resource deadline without broadcasting presence', async () => {
  const { room, socket, storage, values } = fixture();
  Object.assign(socket, { readyState: WebSocket.OPEN });
  const internals = room as unknown as {
    sockets: () => WebSocket[];
    broadcast: () => void;
  };
  internals.sockets = () => [socket];
  const alarms: number[] = [];
  let broadcasts = 0;
  storage.setAlarm = async (deadline: number) => {
    alarms.push(deadline);
  };
  internals.broadcast = () => {
    broadcasts++;
  };
  await room.alarm();
  assert.deepEqual(alarms, [
    (values.get('snapshot') as ReturnType<typeof createMeetRoomSnapshot>)
      .budget!.expiresAt,
  ]);
  assert.equal(broadcasts, 0);
});

test('the resource alarm ends the room and preserves the private rating', async () => {
  const { room, values } = fixture();
  const ratingKey = `room-rating:${token.userId}`;
  const rating = { value: 4, updatedAt: '2026-11-18T10:00:00Z' };
  values.set(ratingKey, rating);
  const snapshot = values.get('snapshot') as ReturnType<
    typeof createMeetRoomSnapshot
  >;
  snapshot.budget!.expiresAt = Date.now() - 1;
  snapshot.budget!.accountedAt = snapshot.budget!.expiresAt - 60_000;
  const broadcasts: unknown[] = [];
  (room as unknown as { broadcast: (messages: unknown[]) => void }).broadcast =
    (messages) => {
      broadcasts.push(...messages);
    };
  await room.alarm();
  const saved = values.get('snapshot') as typeof snapshot;
  assert.equal(saved.ended, true);
  assert.deepEqual(saved.presence, {});
  assert.equal(saved.budget!.participantMilliseconds, 60_000);
  assert.deepEqual(values.get(ratingKey), rating);
  assert.ok(
    broadcasts.some(
      (message) => (message as { type: string }).type === 'room.ended'
    )
  );
});

test('failed media closure stays durable and a premature alarm does not retry the provider', async () => {
  const { room, values } = fixture();
  const snapshot = values.get('snapshot') as ReturnType<
    typeof createMeetRoomSnapshot
  >;
  snapshot.budget!.expiresAt = Date.now() - 1;
  snapshot.budget!.accountedAt = snapshot.budget!.expiresAt - 1000;
  snapshot.tracks.media = {
    userId: token.userId,
    sessionId: 'session',
    mid: '0',
    kind: 'video',
  };
  let calls = 0;
  (room as unknown as { sfuClient: () => unknown }).sfuClient = () => ({
    closeTracks: async () => {
      calls++;
      throw new Error('provider unavailable');
    },
  });
  await room.alarm();
  const saved = values.get('snapshot') as typeof snapshot;
  assert.equal(saved.budget!.cleanupAttempts, 1);
  assert.equal(saved.budget!.pendingPublications!.length, 1);
  assert.ok(saved.budget!.nextCleanupAt! > Date.now());
  await room.alarm();
  assert.equal(calls, 1);
});

const otherId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
function chatEntry(id: string, retained: boolean) {
  return {
    type: 'chat.message' as const,
    id,
    userId: token.userId,
    displayName: 'Ada',
    body: id,
    createdAt: '2026-11-13T01:00:00.000Z',
    retained,
  };
}
function restartRoom() {
  const { room, values, storage, state } = fixture();
  const snapshot = values.get('snapshot') as RoomServiceState;
  const person = snapshot.presence[token.userId]!;
  person.accountId = token.userId;
  person.displayName = 'Ada';
  person.joinedAt = '2026-11-13T01:00:00.000Z';
  person.lastSeenAt = '2020-01-01T00:00:00.000Z';
  snapshot.presence[otherId] = {
    ...person,
    userId: otherId,
    accountId: otherId,
    displayName: 'Bea',
  };
  snapshot.chat = [
    ...Array.from({ length: 600 }, (_, index) => chatEntry(`m${index}`, true)),
    chatEntry('hidden', false),
  ];
  snapshot.miraPrivate = {
    choices: {
      [token.userId]: {
        choice: 'continue',
        version: MIRA_PRIVATE_NOTICE_VERSION,
        meetingId: token.meetingId,
        accountId: token.userId,
        recordedAt: 1_700_000_000_000,
        revision: 4,
      },
      [otherId]: {
        choice: 'mute',
        version: MIRA_PRIVATE_NOTICE_VERSION,
        meetingId: token.meetingId,
        accountId: token.userId,
        recordedAt: 1,
        revision: 9,
      },
    },
    sessions: { [token.userId]: [sessionId] },
  };
  const closes: Array<{ code?: number; reason?: string }> = [];
  const order: string[] = [];
  const sockets = [WebSocket.OPEN, WebSocket.OPEN, WebSocket.CLOSED].map(
    (readyState) => ({
      readyState,
      deserializeAttachment: () => ({ token }),
      close(code?: number, reason?: string) {
        order.push('close');
        closes.push({ code, reason });
        this.readyState = WebSocket.CLOSED;
      },
    })
  );
  (room as unknown as { sockets: () => WebSocket[] }).sockets = () =>
    sockets as unknown as WebSocket[];
  return { room, values, storage, snapshot, closes, order, state };
}
function service(userId: string, body: unknown) {
  return new Request('https://room.example/room-service', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-meet-token': JSON.stringify({
        ...token,
        userId,
        accountId: userId,
        scopes: ['meet:server'],
      }),
    },
    body: JSON.stringify(body),
  });
}

test('a failed restart write does not disconnect clients', async () => {
  const { room, storage, closes } = restartRoom();
  storage.put = async () => {
    throw new Error('storage unavailable');
  };
  await assert.rejects(room.prepareForRestart(), /storage unavailable/);
  assert.deepEqual(closes, []);
});

test('restart preparation restores the same account and drops a transferred choice', async () => {
  const { room, values, storage, closes, order, state } = restartRoom();
  const put = storage.put.bind(storage);
  storage.put = async (key: string, value: unknown) => {
    order.push('persist');
    await put(key, value);
  };
  await room.prepareForRestart();
  assert.deepEqual(closes, [
    { code: 1012, reason: 'service restart' },
    { code: 1012, reason: 'service restart' },
  ]);
  assert.ok(order.indexOf('persist') < order.indexOf('close'));
  const saved = values.get('snapshot') as RoomServiceState;
  assert.equal(saved.presence[token.userId]?.userId, token.userId);
  assert.equal(saved.presence[token.userId]?.accountId, token.userId);
  assert.equal(saved.presence[token.userId]?.displayName, 'Ada');
  assert.equal(
    saved.presence[token.userId]?.joinedAt,
    '2026-11-13T01:00:00.000Z'
  );
  assert.notEqual(
    saved.presence[token.userId]?.lastSeenAt,
    '2020-01-01T00:00:00.000Z'
  );
  assert.equal(saved.presence[otherId]?.userId, otherId);
  assert.equal(saved.presence[otherId]?.accountId, otherId);
  assert.equal(saved.presence[otherId]?.displayName, 'Bea');
  assert.equal(saved.chat?.length, 500);
  assert.equal(saved.chat?.[0]?.id, 'm100');
  assert.equal(saved.chat?.[499]?.id, 'm599');
  assert.equal(
    saved.chat?.some((entry) => entry.id === 'hidden'),
    false
  );
  assert.equal(saved.miraPrivate?.choices[otherId], undefined);
  assert.deepEqual(saved.miraPrivate?.sessions[token.userId], [sessionId]);
  assert.equal(saved.miraPrivate?.choices[token.userId]?.choice, 'continue');
  assert.equal(saved.miraPrivate?.choices[token.userId]?.revision, 4);
  assert.equal(
    saved.miraPrivate?.choices[token.userId]?.meetingId,
    token.meetingId
  );
  assert.equal(
    saved.miraPrivate?.choices[token.userId]?.accountId,
    token.userId
  );

  const restored = new MeetRoomDurableObject(state, {} as MeetRoomEnv);
  const owner = await restored.fetch(
    service(token.userId, { action: 'mira.private.read' })
  );
  const stranger = await restored.fetch(
    service(otherId, { action: 'mira.private.read' })
  );
  const history = await restored.fetch(
    service(token.userId, { action: 'read' })
  );
  const loaded = (restored as unknown as { snapshot: RoomServiceState })
    .snapshot;
  assert.equal(loaded.presence[token.userId]?.userId, token.userId);
  assert.equal(loaded.presence[token.userId]?.accountId, token.userId);
  assert.equal(loaded.presence[token.userId]?.displayName, 'Ada');
  assert.equal(loaded.presence[otherId]?.accountId, otherId);
  assert.equal(loaded.chat?.length, 500);
  assert.equal(loaded.chat?.[0]?.id, 'm100');
  assert.equal(loaded.miraPrivate?.choices[otherId], undefined);
  assert.equal(
    loaded.miraPrivate?.choices[token.userId]?.accountId,
    token.userId
  );
  assert.equal(
    loaded.miraPrivate?.choices[token.userId]?.meetingId,
    token.meetingId
  );
  assert.equal(owner.status, 200);
  assert.deepEqual(await owner.json(), {
    version: MIRA_PRIVATE_NOTICE_VERSION,
    choice: saved.miraPrivate?.choices[token.userId],
    sessions: [sessionId],
    admitted: true,
    shared: false,
  });
  assert.equal(stranger.status, 200);
  assert.deepEqual(await stranger.json(), {
    version: MIRA_PRIVATE_NOTICE_VERSION,
    choice: null,
    sessions: [],
    admitted: true,
    shared: false,
  });
  assert.equal(history.status, 200);
  const replay = (await history.json()) as { chat: Array<{ id: string }> };
  assert.equal(replay.chat.length, 500);
  assert.equal(replay.chat[0]?.id, 'm100');
  assert.equal(replay.chat[499]?.id, 'm599');
  assert.equal(
    replay.chat.some((entry) => entry.id === 'hidden'),
    false
  );
});

test('room-service dispatches private ratings and receipts outside the snapshot', async () => {
  const guestId = '1c7d6a52-6f2b-4f49-9e3f-0f0e2b6f8d11';
  const memberId = '6a0f3d4e-2b7c-4f8a-9d1e-3c5b7a9e1f20';
  const guest = meetRealtimeTokenPayloadSchema.parse({
    ...token,
    role: 'speaker',
    scopes: ['meet:server'],
    userId: guestId,
    accountId: guestId,
  });
  const ended = {
    ...admitOrHold(createMeetRoomSnapshot(), guest, new Date().toISOString())
      .state,
    ended: true,
  };
  const values = new Map<string, unknown>([['snapshot', ended]]);
  const storage = {
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
    transaction: async <T>(
      run: (transaction: {
        get: (key: string) => Promise<unknown>;
        put: (key: string, value: unknown) => Promise<void>;
      }) => Promise<T>
    ) => run(storage),
    getAlarm: async () => null,
    setAlarm: async (_deadline: number) => {},
  };
  const room = new MeetRoomDurableObject(
    {
      storage,
      setWebSocketAutoResponse: () => {},
      getWebSockets: () => [],
      waitUntil: () => {},
      blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    } as unknown as DurableObjectState,
    {} as MeetRoomEnv
  );
  const call = (actor: typeof guest, body: unknown) =>
    room.fetch(
      new Request('https://room.example/room-service', {
        method: 'POST',
        headers: { 'x-meet-token': JSON.stringify(actor) },
        body: JSON.stringify(body),
      })
    );
  const snapshotBefore = JSON.stringify(values.get('snapshot'));
  const writes = () =>
    (values.get('usage-http-requests') as { writes: number }).writes;

  await call(guest, { action: 'rating.read' });
  const beforeSet = writes();
  const first = await call(guest, { action: 'rating.set', value: 4 });
  assert.deepEqual(await first.json(), { rating: 4 });
  // The request itself plus the private write and its counter write.
  assert.equal(writes(), beforeSet + 3);
  const beforeRetry = writes();
  const retry = await call(guest, { action: 'rating.set', value: 4 });
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { rating: 4 });
  // A same-value retry only accounts for the HTTP request.
  assert.equal(writes(), beforeRetry + 1);
  const second = await call(guest, { action: 'rating.set', value: 2 });
  assert.deepEqual(await second.json(), { rating: 2 });
  assert.deepEqual(
    await (await call(guest, { action: 'rating.read' })).json(),
    { rating: 2 }
  );
  assert.equal(
    (values.get(`room-rating:${guestId}`) as { value: number }).value,
    2
  );

  const absent = await call(
    meetRealtimeTokenPayloadSchema.parse({
      ...guest,
      userId: memberId,
      accountId: memberId,
      scopes: ['meet:server', 'meet:workspace-member'],
    }),
    { action: 'rating.set', value: 5 }
  );
  assert.equal(absent.status, 403);
  assert.equal(values.has(`room-rating:${memberId}`), false);

  const receipt = await call(guest, {
    action: 'personal.begin',
    id: '7e1d2c3b-4a5f-4e6d-8c7b-9a0f1e2d3c4b',
    startedAt: Date.now(),
    fingerprint: 'a'.repeat(64),
  });
  assert.deepEqual(await receipt.json(), {
    started: true,
    supportsFinalization: true,
  });
  assert.ok(values.has(`personal-receipts:${guestId}`));
  assert.equal(JSON.stringify(values.get('snapshot')), snapshotBefore);
});
