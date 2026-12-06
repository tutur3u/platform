import assert from 'node:assert/strict';
import { test } from 'bun:test';
import {
  getMeetRealtimeScopesForRole,
  meetRealtimeTokenPayloadSchema,
  type MeetRealtimeServerMessage,
  type MeetRoomSnapshot,
} from '../../../packages/realtime/src/meet';
import { MeetRoomDurableObject, type MeetRoomEnv } from './room-do';

globalThis.WebSocketRequestResponsePair =
  class {} as typeof WebSocketRequestResponsePair;
const NativeResponse = Response;
Object.assign(globalThis, {
  Response: class extends NativeResponse {
    constructor(body?: BodyInit | null, init?: ResponseInit) {
      super(body, init?.status === 101 ? { ...init, status: 200 } : init);
    }
  },
});

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function tokenFor(n: number, extra: Record<string, unknown> = {}) {
  const role = n === 1 ? 'host' : 'speaker';
  return meetRealtimeTokenPayloadSchema.parse({
    userId: id(n),
    accountId: id(n + 100),
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    mode: 'call',
    meetingApp: 'meet',
    exp: Math.floor(Date.now() / 1000) + 600,
    meetingId: '11111111-1111-4111-8111-111111111111',
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId: 'ws:meeting',
    scopes: getMeetRealtimeScopesForRole(role),
    ...extra,
  });
}

function fixture(env: Partial<MeetRoomEnv> = {}) {
  const values = new Map<string, unknown>();
  const sockets: WebSocket[] = [];
  let joining: WebSocket | undefined;
  Object.assign(globalThis, {
    WebSocketPair: class {
      0 = {};
      1 = joining;
    },
  });
  const state = {
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    setWebSocketAutoResponse: () => undefined,
    getWebSockets: () => sockets,
    acceptWebSocket: (socket: WebSocket) => {
      sockets.push(socket);
    },
    waitUntil: () => undefined,
    storage: {
      get: async (key: string) => values.get(key),
      put: async (key: string, value: unknown) => {
        values.set(key, structuredClone(value));
      },
      getAlarm: async () => null,
      setAlarm: async () => undefined,
    },
  } as unknown as DurableObjectState;
  let room = new MeetRoomDurableObject(state, env as MeetRoomEnv);
  async function join(token: ReturnType<typeof tokenFor>) {
    const messages: MeetRealtimeServerMessage[] = [];
    const socket = {
      readyState: WebSocket.OPEN as number,
      send: (raw: string) => messages.push(JSON.parse(raw)),
      close: () => undefined,
      deserializeAttachment: () => ({ token }),
      serializeAttachment: () => undefined,
    } as unknown as WebSocket;
    joining = socket;
    await room.fetch(
      new Request('https://meet.test/realtime', {
        headers: {
          'x-meet-token': JSON.stringify(token),
          Upgrade: 'websocket',
        },
      })
    );
    return { socket, messages };
  }
  const send = (socket: WebSocket, message: object) =>
    room.webSocketMessage(socket, JSON.stringify(message));
  const snapshot = () => values.get('snapshot') as MeetRoomSnapshot;
  const readEventAudit = (token: ReturnType<typeof tokenFor>) =>
    room.fetch(
      new Request('https://meet.test/room-state?eventAudit=1', {
        headers: { 'x-meet-token': JSON.stringify(token) },
      })
    );
  const service = (token: ReturnType<typeof tokenFor>, body: object) =>
    room.fetch(
      new Request('https://meet.test/room-service', {
        method: 'POST',
        headers: { 'x-meet-token': JSON.stringify(token) },
        body: JSON.stringify(body),
      })
    );
  const restart = () => {
    room = new MeetRoomDurableObject(state, env as MeetRoomEnv);
  };
  return { join, send, snapshot, readEventAudit, service, restart };
}

const heldSettings = (messages: MeetRealtimeServerMessage[]) =>
  messages.filter((message) => message.type === 'room.settings');

test('a default activity the host sets is kept and echoed to the sender and the room', async () => {
  const { join, send, snapshot } = fixture();
  const host = await join(tokenFor(1));
  const other = await join(tokenFor(2, { admission: 'open' }));
  host.messages.length = other.messages.length = 0;
  for (const toolId of ['live-qa', 'pen-whiteboard', 'live-flashcards']) {
    await send(host.socket, {
      type: 'room.settings.update',
      requestId: `req-${toolId}`,
      settings: { defaultActivity: `tool:${toolId}` },
    });
    assert.equal(snapshot().settings?.defaultActivity, `tool:${toolId}`);
    assert.ok(
      heldSettings(host.messages).some(
        (message) =>
          message.type === 'room.settings' &&
          message.requestId === `req-${toolId}` &&
          message.settings.defaultActivity === `tool:${toolId}`
      )
    );
    assert.ok(
      heldSettings(other.messages).some(
        (message) =>
          message.type === 'room.settings' &&
          message.settings.defaultActivity === `tool:${toolId}`
      )
    );
  }
});

test('automatic admission admits the signed-in people who arrive and who already wait, never guests', async () => {
  const { join, send, snapshot } = fixture();
  const host = await join(tokenFor(1));
  const waiting = await join(tokenFor(2));
  const guest = await join(tokenFor(3, { guest: true }));
  assert.deepEqual(Object.keys(snapshot().waiting).sort(), [id(2), id(3)]);
  await send(host.socket, {
    type: 'room.settings.update',
    requestId: 'skip',
    settings: { skipLobby: true },
  });
  assert.equal(snapshot().settings?.skipLobby, true);
  assert.ok(snapshot().presence[id(2)]);
  assert.deepEqual(Object.keys(snapshot().waiting), [id(3)]);
  assert.ok(
    waiting.messages.some(
      (message) => message.type === 'admission.result' && message.admitted
    )
  );
  assert.ok(
    !guest.messages.some((message) => message.type === 'admission.result')
  );
  await join(tokenFor(4));
  assert.ok(snapshot().presence[id(4)]);
  assert.ok(!snapshot().waiting[id(4)]);
});

test('a refused settings write names its request', async () => {
  const { join, send, snapshot } = fixture();
  await join(tokenFor(1));
  const member = await join(tokenFor(2, { admission: 'open' }));
  member.messages.length = 0;
  await send(member.socket, {
    type: 'room.settings.update',
    requestId: 'denied',
    settings: { skipLobby: true },
  });
  assert.equal(snapshot().settings?.skipLobby, undefined);
  assert.deepEqual(
    member.messages.filter((message) => message.type === 'error'),
    [{ type: 'error', error: 'permission_denied', requestId: 'denied' }]
  );
});

test('reads persisted event audit records only for authenticated staff hosts', async () => {
  const { join, send, snapshot, readEventAudit } = fixture();
  const staff = tokenFor(1, { eventHost: true });
  const host = await join(staff);
  await send(host.socket, {
    type: 'room.settings.update',
    settings: { eventMode: true },
  });
  const eventExpiry = snapshot().settings?.eventModeExpiresAt;
  assert.ok(eventExpiry);
  const disable = {
    type: 'room.settings.update',
    settings: { eventMode: { disable: eventExpiry } },
  };
  await send(host.socket, disable);
  await send(host.socket, disable);
  assert.equal(snapshot().settings?.eventModeExpiresAt, undefined);
  assert.deepEqual(
    snapshot().eventActivationAudit?.map((entry) => entry.action),
    ['event_enabled', 'event_disabled']
  );
  const allowed = await readEventAudit(staff);
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), {
    activations: snapshot().eventActivationAudit,
    admissions: [],
  });
  assert.equal((await readEventAudit(tokenFor(1))).status, 403);
  assert.equal((await readEventAudit(tokenFor(2))).status, 403);
});

test('live Upskii closure survives room restart and blocks starting an attempt', async () => {
  const { join, send, service, snapshot, restart } = fixture({
    MEET_UPSKII_LIVE_ENABLED: 'true',
  });
  const hostToken = tokenFor(1);
  const learnerToken = tokenFor(2, { admission: 'open' });
  const host = await join(hostToken);
  const learner = await join(learnerToken);
  await send(host.socket, {
    type: 'upskii.present.set',
    item: {
      kind: 'assessment',
      id: 'upskii-quiz',
      title: 'Quiz',
      url: 'https://app.upskii.com',
    },
  });
  const presentationKey = snapshot().upskiiPresentation?.instanceId;
  assert.ok(presentationKey);
  const control = (operation: object) => ({
    action: 'upskii.native.live',
    presentationKey,
    operation,
  });
  const hostService = {
    ...hostToken,
    scopes: [...hostToken.scopes, 'meet:server'],
  };
  const learnerService = {
    ...learnerToken,
    scopes: [...learnerToken.scopes, 'meet:server'],
  };
  const launch = await service(hostService, {
    ...control({
      action: 'live_launch',
      mode: 'self-paced',
      durationSeconds: 60,
      leaderboard: false,
    }),
    policy: {
      revision: 'v1',
      allowGuests: false,
      questionCount: 1,
      maxDurationSeconds: 60,
    },
  });
  assert.equal(launch.status, 200);
  assert.ok(
    learner.messages.some(
      (message) => message.type === 'upskii.presentation' && message.live
    )
  );
  assert.ok(
    host.messages.some((message) => message.type === 'upskii.live.progress')
  );
  assert.ok(
    !learner.messages.some((message) => message.type === 'upskii.live.progress')
  );
  assert.equal(
    (await service(hostService, control({ action: 'live_close' }))).status,
    200
  );
  assert.equal(snapshot().upskiiLive?.closed, true);
  restart();
  const context = {
    action: 'upskii.native.context',
    presentationKey,
    live: true,
  };
  const read = await service(learnerService, {
    ...context,
    operation: 'state',
  });
  assert.equal(read.status, 200);
  assert.equal(
    ((await read.json()) as { live?: { closed: boolean } }).live?.closed,
    true
  );
  assert.equal(
    (await service(learnerService, { ...context, operation: 'start' })).status,
    409
  );
  assert.equal(
    (await service(hostService, control({ action: 'live_reveal' }))).status,
    200
  );
});

const liveActivitiesOn = {
  MEET_LIVE_ACTIVITIES: 'true',
  MEET_LIVE_ACTIVITIES_ROOM_IDS: 'ws:other, ws:meeting',
};
const afterSettings = (messages: MeetRealtimeServerMessage[]) =>
  messages[
    messages.findIndex((message) => message.type === 'room.settings') + 1
  ];

test('live activities stay dark without the switch or the allowlist', async () => {
  for (const env of [
    {},
    { MEET_LIVE_ACTIVITIES: 'true' },
    { ...liveActivitiesOn, MEET_LIVE_ACTIVITIES: 'false' },
    { MEET_LIVE_ACTIVITIES: 'true', MEET_LIVE_ACTIVITIES_ROOM_IDS: 'ws:other' },
  ]) {
    const { join, send, snapshot } = fixture(env);
    const host = await join(tokenFor(1));
    const settings = heldSettings(host.messages)[0];
    assert.ok(settings?.type === 'room.settings');
    assert.ok(!settings.features?.includes('liveActivities'));
    const other = await join(tokenFor(2, { admission: 'open' }));
    host.messages.length = other.messages.length = 0;
    await send(host.socket, {
      type: 'activity.live.start',
      activityId: 'tool:polls',
      requestId: 'start',
    });
    assert.deepEqual(host.messages, [
      {
        type: 'error',
        error: 'live_activities_unavailable',
        requestId: 'start',
      },
    ]);
    assert.deepEqual(other.messages, []);
    assert.equal(snapshot().roomActivities, undefined);
    assert.equal(snapshot().roomActivitiesEnabled, undefined);
  }
});

test('an allowlisted room lists the feature and sends a late joiner the live list after room.settings', async () => {
  const { join, send, snapshot } = fixture(liveActivitiesOn);
  const host = await join(tokenFor(1));
  const settings = heldSettings(host.messages)[0];
  assert.ok(settings?.type === 'room.settings');
  assert.ok(settings.features?.includes('liveActivities'));
  assert.equal(afterSettings(host.messages)?.type, 'room.activities');
  const other = await join(tokenFor(2, { admission: 'open' }));
  other.messages.length = 0;
  await send(host.socket, {
    type: 'activity.live.start',
    activityId: 'tool:polls',
    requestId: 'start',
  });
  assert.deepEqual(
    snapshot().roomActivities?.map((activity) => activity.id),
    ['tool:polls']
  );
  assert.ok(
    other.messages.some(
      (message) =>
        message.type === 'navigation' &&
        message.mode === 'summon' &&
        message.ask === true &&
        message.view?.surface === 'tool'
    )
  );
  assert.ok(
    other.messages.some(
      (message) =>
        message.type === 'room.activities' &&
        message.live.map((activity) => activity.id).join() === 'tool:polls'
    )
  );
  const late = await join(tokenFor(3, { admission: 'open' }));
  const next = afterSettings(late.messages);
  assert.ok(next?.type === 'room.activities');
  assert.deepEqual(
    next.live.map((activity) => activity.id),
    ['tool:polls']
  );
});
