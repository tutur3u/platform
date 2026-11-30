import assert from 'node:assert/strict';
import { test } from 'bun:test';
import {
  getMeetRealtimeScopesForRole,
  meetRealtimeTokenPayloadSchema,
  type MeetRealtimeServerMessage,
  type MeetRoomSnapshot,
  createMeetRoomSnapshot,
} from '../../../packages/realtime/src/meet';
import { signMeetRealtimeToken } from '../../../packages/realtime/src/meet/token';
import { meetRoomRequest } from './meet-room-worker';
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

function fixture(
  beforeSnapshotWrite?: (snapshot: MeetRoomSnapshot) => Promise<void>,
  env = {} as MeetRoomEnv,
  stored?: MeetRoomSnapshot
) {
  const values = new Map<string, unknown>();
  if (stored) values.set('snapshot', stored);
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
        if (key === 'snapshot')
          await beforeSnapshotWrite?.(value as MeetRoomSnapshot);
        values.set(key, structuredClone(value));
      },
      getAlarm: async () => null,
      setAlarm: async () => undefined,
    },
  } as unknown as DurableObjectState;
  const room = new MeetRoomDurableObject(state, env);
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
  const patch = (token: ReturnType<typeof tokenFor>, body: object) =>
    room.fetch(
      new Request('https://meet.test/room-state', {
        method: 'PATCH',
        headers: { 'x-meet-token': JSON.stringify(token) },
        body: JSON.stringify(body),
      })
    );
  return { join, send, snapshot, readEventAudit, service, patch };
}

const defaults = (revision: string, settings: Record<string, unknown>) => ({
  roomDefaults: { revision, settings },
  limits: { maxParticipants: 50 },
});

test('a new room starts from the workspace defaults the first token carries', async () => {
  const { join, snapshot } = fixture();
  await join(tokenFor(1, defaults('1', { skipLobby: true, micsLocked: true })));
  assert.deepEqual(snapshot().settings, {
    shareNotes: false,
    skipLobby: true,
    micsLocked: true,
  });
  // The lobby preset already holds for the next signed-in person.
  await join(tokenFor(2, defaults('1', { skipLobby: true, micsLocked: true })));
  assert.ok(snapshot().presence[id(2)]);
  assert.deepEqual(Object.keys(snapshot().waiting), []);
});

test('note-sharing presets require current signed authorization and operator approval', async () => {
  const env = {
    MEET_AI_DISABLED: 'false',
    MEET_AI_PROTECTED_WORKSPACE_IDS: id(900),
  } as MeetRoomEnv;
  const preset = defaults('1', {
    shareNotes: true,
    shareNotesAfterMeeting: true,
  });
  const room = fixture(undefined, env);
  const authorized = {
    ...preset,
    roomDefaults: {
      ...preset.roomDefaults,
      notesSharingUntil: Math.floor(Date.now() / 1000) + 30,
    },
  };
  await room.join(tokenFor(1, preset));
  assert.equal(room.snapshot().settings?.shareNotes, false);
  assert.notEqual(room.snapshot().settings?.shareNotesAfterMeeting, true);
  await room.join(
    tokenFor(2, {
      ...authorized,
      roomDefaults: { ...authorized.roomDefaults, notesSharingUntil: 1 },
    })
  );
  assert.equal(room.snapshot().settings?.shareNotes, false);
  await room.join(tokenFor(3, authorized));
  assert.equal(room.snapshot().settings?.shareNotes, true);
  assert.equal(room.snapshot().settings?.shareNotesAfterMeeting, true);

  const contained = fixture(undefined, { ...env, MEET_AI_DISABLED: 'true' });
  await contained.join(tokenFor(1, authorized));
  assert.equal(contained.snapshot().settings?.shareNotes, false);
  assert.notEqual(contained.snapshot().settings?.shareNotesAfterMeeting, true);
});

test('stored legacy rooms keep note sharing off with a valid defaults claim', async () => {
  const stored = createMeetRoomSnapshot();
  delete stored.settingsOverrides;
  stored.lifecycle = { version: 0, hadConnection: true };
  stored.settings = { shareNotes: false, shareNotesAfterMeeting: false };
  const room = fixture(
    undefined,
    {
      MEET_AI_DISABLED: 'false',
      MEET_AI_PROTECTED_WORKSPACE_IDS: id(900),
    } as MeetRoomEnv,
    stored
  );
  const preset = defaults('1', {
    shareNotes: true,
    shareNotesAfterMeeting: true,
    saveChat: true,
  });
  await room.join(
    tokenFor(1, {
      ...preset,
      roomDefaults: {
        ...preset.roomDefaults,
        notesSharingUntil: Math.floor(Date.now() / 1000) + 30,
      },
    })
  );
  assert.equal(room.snapshot().settings?.shareNotes, false);
  assert.equal(room.snapshot().settings?.shareNotesAfterMeeting, false);
  assert.equal(room.snapshot().settings?.saveChat, true);
});

test('a signed room-state write keeps the host’s note-sharing choice', async () => {
  const room = fixture(undefined, {
    MEET_AI_DISABLED: 'false',
    MEET_AI_PROTECTED_WORKSPACE_IDS: id(900),
  } as MeetRoomEnv);
  const host = tokenFor(1);
  await room.join(host);
  const response = await room.patch(host, {
    shareNotes: false,
    shareNotesAfterMeeting: false,
  });
  assert.equal(response.status, 200);
  const preset = defaults('1', {
    shareNotes: true,
    shareNotesAfterMeeting: true,
  });
  await room.join(
    tokenFor(2, {
      ...preset,
      roomDefaults: {
        ...preset.roomDefaults,
        notesSharingUntil: Math.floor(Date.now() / 1000) + 30,
      },
    })
  );
  assert.equal(room.snapshot().settings?.shareNotes, false);
  assert.equal(room.snapshot().settings?.shareNotesAfterMeeting, false);
  assert.deepEqual(room.snapshot().settingsOverrides, [
    'shareNotes',
    'shareNotesAfterMeeting',
  ]);
});

test("a host's choice in the call wins over a later workspace default", async () => {
  const { join, send, snapshot } = fixture();
  const host = await join(tokenFor(1, defaults('1', { micsLocked: true })));
  await send(host.socket, {
    type: 'room.settings.update',
    requestId: 'unlock',
    settings: { micsLocked: false },
  });
  const other = await join(
    tokenFor(2, {
      ...defaults('2', { micsLocked: true, saveChat: false }),
      admission: 'open',
    })
  );
  assert.equal(snapshot().settings?.micsLocked, false);
  assert.equal(snapshot().settings?.saveChat, false);
  assert.ok(
    other.messages.some(
      (message) =>
        message.type === 'room.settings' && message.settings.saveChat === false
    ) ||
      host.messages.some(
        (message) =>
          message.type === 'room.settings' &&
          message.settings.saveChat === false
      )
  );
});

test('an explicit host choice matching the current default survives an update', async () => {
  const { join, send, snapshot } = fixture();
  const host = await join(tokenFor(1, defaults('1', { micsLocked: true })));
  await send(host.socket, {
    type: 'room.settings.update',
    settings: { micsLocked: true },
  });
  await join(
    tokenFor(2, defaults('2', { micsLocked: false, camerasLocked: true }))
  );
  assert.deepEqual(snapshot().settingsOverrides, ['micsLocked']);
  assert.equal(snapshot().settings?.micsLocked, true);
  assert.equal(snapshot().settings?.camerasLocked, true);
});

test('WebSocket admission keeps the latest workspace revision', async () => {
  const { join, snapshot } = fixture();
  await join(tokenFor(1, defaults('10', { skipLobby: false })));
  await join(tokenFor(2, defaults('9', { skipLobby: true })));
  assert.equal(snapshot().settingsDefaults?.revision, '10');
  assert.equal(snapshot().settings?.skipLobby, false);
  assert.ok(snapshot().waiting[id(2)]);
});

test('the Worker refuses non-service room requests before routing to storage', async () => {
  const secret = 'synthetic-room-secret';
  const url = new URL('https://meet.test/room-service');
  const response = await meetRoomRequest(
    new Request(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${signMeetRealtimeToken(tokenFor(2), secret)}`,
      },
    }),
    url,
    {
      MEET_REALTIME_TOKEN_SECRET: secret,
      MEET_ROOM: {
        idFromName: () => assert.fail('Forbidden request reached room routing'),
      } as unknown as MeetRoomEnv['MEET_ROOM'],
    }
  );
  assert.equal(response.status, 403);
});

test('a participant cannot write or announce defaults through room service', async () => {
  const { join, service, snapshot } = fixture();
  const host = await join(tokenFor(1, defaults('1', { micsLocked: false })));
  const stored = snapshot();
  const sent = host.messages.length;
  const response = await service(
    tokenFor(2, defaults('2', { micsLocked: true })),
    { action: 'room.title.set', title: 'Weekly sync' }
  );
  assert.equal(response.status, 403);
  assert.equal(snapshot(), stored);
  assert.equal(host.messages.length, sent);
});

test('room service announces a defaults update only after persistence', async () => {
  const started = Promise.withResolvers<void>();
  const write = Promise.withResolvers<void>();
  const { join, service, snapshot } = fixture(async (state) => {
    if (state.settingsDefaults?.revision !== '2') return;
    started.resolve();
    await write.promise;
  });
  const host = await join(tokenFor(1, defaults('1', { micsLocked: false })));
  const sent = host.messages.length;
  const response = service(
    tokenFor(1, {
      ...defaults('2', { micsLocked: true }),
      scopes: [...getMeetRealtimeScopesForRole('host'), 'meet:server'],
    }),
    { action: 'room.title.set', title: 'Weekly sync' }
  );
  try {
    await started.promise;
    assert.equal(snapshot().settingsDefaults?.revision, '1');
    assert.equal(host.messages.length, sent);
  } finally {
    write.resolve();
  }
  assert.equal((await response).status, 200);
  assert.equal(snapshot().settings?.micsLocked, true);
  assert.ok(
    host.messages
      .slice(sent)
      .some(
        (message) =>
          message.type === 'room.settings' &&
          message.settings.micsLocked === true
      )
  );
});

test('the Meet server announces a stored title to everyone in the room', async () => {
  // The creator granted account 103 (user 3) the room-admin role.
  const { join, service } = fixture(undefined, undefined, {
    ...createMeetRoomSnapshot(),
    roomAdmins: [id(103)],
  });
  const host = await join(tokenFor(1));
  const other = await join(tokenFor(2, { admission: 'open' }));
  const coHost = tokenFor(3, {
    scopes: [
      ...getMeetRealtimeScopesForRole('speaker'),
      'meet:server',
      'class:cohost',
    ],
  });
  const response = await service(coHost, {
    action: 'room.title.set',
    title: 'Weekly sync',
  });
  assert.equal(response.status, 200);
  for (const person of [host, other])
    assert.ok(
      person.messages.some(
        (message) =>
          message.type === 'room.title.changed' &&
          message.title === 'Weekly sync'
      )
    );
  const participant = tokenFor(4, {
    scopes: [...getMeetRealtimeScopesForRole('speaker'), 'meet:server'],
  });
  assert.equal(
    (
      await service(participant, {
        action: 'room.title.set',
        title: 'Not mine',
      })
    ).status,
    403
  );
});
