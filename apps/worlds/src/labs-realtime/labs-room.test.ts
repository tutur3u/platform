import { describe, expect, it, vi } from 'vitest';
import { issueLabsAdmission, labsRoomName } from './labs-admission.ts';
import { MAX_CRDT_UPDATE_BYTES } from './labs-protocol.ts';
import {
  createLabsRoom,
  LABS_ROOM_PATH,
  LABS_STOP_PATH,
  MAX_FRAMES_PER_SECOND,
  MAX_LABS_ROOM_PLAYERS,
} from './labs-room.ts';

const SECRET = 'fixture only labs room admission secret';
const STOP_SECRET = 'fixture only labs operator stop secret';
const ORIGIN = 'https://worlds.example';
const SERVER = '10000000-0000-4000-8000-000000000001';
const ANOTHER_SERVER = '10000000-0000-4000-8000-000000000002';
const actor = (n = 0) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

class FixtureSocket {
  readyState = 1;
  attachment: unknown;
  messages: unknown[] = [];
  closed?: number;

  send(message: string) {
    this.messages.push(JSON.parse(message));
  }

  close(code: number) {
    this.closed = code;
    this.readyState = 3;
  }

  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment() {
    return structuredClone(this.attachment);
  }
}

function fixture() {
  let time = 1_000_000;
  const clock = () => time;
  const sockets: FixtureSocket[] = [];
  const storage = new Map<string, boolean>();
  const persistence = {
    loadSnapshot: vi.fn(async () => ({ opSeq: '1', state: 'AQ==' })),
    appendUpdate: vi.fn(async () => ({ opSeq: '2' })),
  };
  const Room = createLabsRoom({
    clock,
    upgrade() {
      return {
        server: new FixtureSocket(),
        response: new Response(null, { status: 200 }),
      };
    },
  });
  const rooms = { idFromName: (name: string) => ({ toString: () => name }) };
  const context = {
    id: rooms.idFromName(labsRoomName(SERVER)),
    storage: {
      get: async (key: string) => storage.get(key),
      put: async (key: string, value: boolean) => {
        storage.set(key, value);
      },
    },
    getWebSockets: () => sockets,
    acceptWebSocket: (socket: FixtureSocket) => sockets.push(socket),
  };
  const restart = () =>
    new Room(context, {
      WORLDS_LABS_ORIGIN: ORIGIN,
      WORLDS_LABS_ADMISSION_SECRET: SECRET,
      WORLDS_LABS_STOP_SECRET: STOP_SECRET,
      WORLDS_LABS_ROOMS: rooms,
      WORLDS_LABS_PERSISTENCE: persistence,
    });
  async function grant(
    serverId = SERVER,
    actorId = actor(),
    audience: 'join' | 'stop' = 'join'
  ) {
    return issueLabsAdmission(
      serverId,
      async () => ({
        id: actorId,
        role: audience === 'stop' ? 'admin' : 'member',
        sessionExpiresAt: 2_000,
      }),
      audience === 'stop' ? STOP_SECRET : SECRET,
      clock,
      audience
    );
  }
  function request(
    token: string | null,
    path = LABS_ROOM_PATH,
    origin = ORIGIN
  ) {
    const method = path === LABS_STOP_PATH ? 'POST' : 'GET';
    return new Request(`https://internal.example${path}`, {
      method,
      headers: {
        upgrade: 'websocket',
        authorization: `Bearer ${token}`,
        origin,
      },
    });
  }
  const room = restart();
  return {
    advance: (ms: number) => {
      time += ms;
    },
    grant,
    persistence,
    request,
    restart,
    room,
    sockets,
    storage,
    async connect(index = 0) {
      const response = await room.fetch(
        request(await grant(SERVER, actor(index)))
      );
      expect(response.ok).toBe(true);
      const socket = sockets.at(-1);
      if (!socket) throw new Error('Upgrade did not accept a socket');
      return socket;
    },
  };
}

describe('LabsRoom', () => {
  it('requires the signed room, authenticated actor, correct origin and an unexpired grant', async () => {
    const f = fixture();
    const token = await f.grant();
    expect(
      (await f.room.fetch(f.request(await f.grant(ANOTHER_SERVER)))).status
    ).toBe(403);
    expect(
      (
        await f.room.fetch(
          f.request(token, LABS_ROOM_PATH, 'https://other.example')
        )
      ).status
    ).toBe(403);
    expect(
      (await f.room.fetch(f.request(token, `${LABS_ROOM_PATH}?token=fixture`)))
        .status
    ).toBe(400);
    expect((await f.room.fetch(f.request(`${token}A`))).status).toBe(401);
    f.advance(29_999);
    const socket = await f.connect();
    expect(socket.attachment).toMatchObject({
      serverId: SERVER,
      participant: { actorId: actor(), role: 'member' },
    });
    f.advance(1);
    expect((await f.room.fetch(f.request(token))).status).toBe(401);
  });

  it('enforces capacity and rejects a concurrent connection for the same actor', async () => {
    const f = fixture();
    for (let i = 0; i < MAX_LABS_ROOM_PLAYERS; i++) await f.connect(i);
    expect((await f.room.fetch(f.request(await f.grant()))).status).toBe(409);
    const overflow = await f.grant(SERVER, actor(MAX_LABS_ROOM_PLAYERS));
    expect((await f.room.fetch(f.request(overflow))).status).toBe(429);
    expect(f.sockets).toHaveLength(64);
  });

  it('enforces a sliding window per socket across a hibernation wake', async () => {
    const f = fixture();
    const socket = await f.connect();
    const peer = await f.connect(1);
    const message = '{"type":"presence.join"}';
    f.advance(999);
    for (let i = 0; i < MAX_FRAMES_PER_SECOND; i++)
      await f.room.webSocketMessage(socket, message);
    f.advance(2);
    const awakened = f.restart();
    await awakened.webSocketMessage(socket, message);
    await awakened.webSocketMessage(peer, message);
    expect(socket.closed).toBe(1008);
    expect(peer.closed).toBeUndefined();
  });

  it('allows a frame once the oldest admission leaves the sliding window', async () => {
    const f = fixture();
    const socket = await f.connect();
    const frame = '{"type":"presence.join"}';
    for (let i = 0; i < MAX_FRAMES_PER_SECOND; i++)
      await f.room.webSocketMessage(socket, frame);
    f.advance(1_000);
    await f.room.webSocketMessage(socket, frame);
    expect(socket.closed).toBeUndefined();
  });

  it('bounds decoded update bytes and passes accepted Yjs bytes through to durable persistence', async () => {
    const f = fixture();
    const socket = await f.connect();
    const peer = await f.connect(1);
    await f.room.webSocketMessage(socket, '{"type":"sync.hello"}');
    expect(f.persistence.loadSnapshot).toHaveBeenCalledWith({
      actorId: actor(),
      serverId: SERVER,
    });
    expect(socket.messages).toEqual([
      { type: 'sync.snapshot', opSeq: '1', state: 'AQ==' },
    ]);
    const update = btoa('\x01'.repeat(MAX_CRDT_UPDATE_BYTES));
    const frame = (bytes: string) =>
      JSON.stringify({ type: 'sync.update', update: bytes });
    await f.room.webSocketMessage(socket, frame(update));
    expect(f.persistence.appendUpdate).toHaveBeenCalledWith({
      actorId: actor(),
      serverId: SERVER,
      update: new Uint8Array(MAX_CRDT_UPDATE_BYTES).fill(1),
    });
    expect(peer.messages).toEqual([
      { type: 'sync.update', opSeq: '2', update },
    ]);
    await f.room.webSocketMessage(
      socket,
      frame(btoa('\x01'.repeat(MAX_CRDT_UPDATE_BYTES + 1)))
    );
    expect(socket.closed).toBe(1009);
    expect(f.persistence.appendUpdate).toHaveBeenCalledTimes(1);
  });

  it('publishes only server-stamped presence and bounded selections', async () => {
    const f = fixture();
    const socket = await f.connect();
    const peer = await f.connect(1);
    await f.room.webSocketMessage(
      socket,
      JSON.stringify({
        type: 'awareness.update',
        awareness: {
          cursor: { x: 1, y: 2, z: 3 },
          actorId: actor(9),
          role: 'admin',
        },
      })
    );
    await f.room.webSocketMessage(
      socket,
      '{"type":"selection","selection":{"id":"object-1","kind":"block"}}'
    );
    expect(peer.messages).toEqual([
      {
        type: 'awareness.update',
        cursor: { x: 1, y: 2, z: 3 },
        participant: { actorId: actor(), role: 'member' },
      },
      {
        type: 'selection',
        selection: { id: 'object-1', kind: 'block' },
        participant: { actorId: actor(), role: 'member' },
      },
    ]);
    expect(f.persistence.appendUpdate).not.toHaveBeenCalled();
  });

  it('latches an operator-only stop, closes open sockets, and survives a restart', async () => {
    const f = fixture();
    const socket = await f.connect();
    const member = await f.grant();
    expect((await f.room.fetch(f.request(member, LABS_STOP_PATH))).status).toBe(
      401
    );
    const wrongRoom = await f.grant(ANOTHER_SERVER, actor(9), 'stop');
    expect(
      (await f.room.fetch(f.request(wrongRoom, LABS_STOP_PATH))).status
    ).toBe(403);
    const operator = await f.grant(SERVER, actor(9), 'stop');
    expect(
      (await f.room.fetch(f.request(operator, LABS_ROOM_PATH))).status
    ).toBe(401);
    expect(
      (await f.room.fetch(f.request(operator, LABS_STOP_PATH))).status
    ).toBe(204);
    expect(socket.closed).toBe(1001);
    expect(f.storage.get('labs:stopped:v1')).toBe(true);

    const restarted = f.restart();
    expect(
      (await restarted.fetch(f.request(await f.grant(SERVER, actor(1))))).status
    ).toBe(503);
    await restarted.webSocketMessage(
      socket,
      '{"type":"sync.update","update":"AQ=="}'
    );
    expect(f.persistence.appendUpdate).not.toHaveBeenCalled();
  });

  it('prevents queued persistence after stop and drops acknowledgements from an in-flight write', async () => {
    const f = fixture();
    const socket = await f.connect();
    const peer = await f.connect(1);
    let release: ((value: { opSeq: string }) => void) | undefined;
    f.persistence.appendUpdate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const first = f.room.webSocketMessage(
      socket,
      '{"type":"sync.update","update":"AQ=="}'
    );
    await vi.waitFor(() =>
      expect(f.persistence.appendUpdate).toHaveBeenCalledTimes(1)
    );
    const second = f.room.webSocketMessage(
      peer,
      '{"type":"sync.update","update":"Ag=="}'
    );
    const operator = await f.grant(SERVER, actor(9), 'stop');
    expect(
      (await f.room.fetch(f.request(operator, LABS_STOP_PATH))).status
    ).toBe(204);
    release?.({ opSeq: '2' });
    await Promise.all([first, second]);
    expect(f.persistence.appendUpdate).toHaveBeenCalledTimes(1);
    expect(socket.messages).toEqual([]);
    expect(peer.messages).toEqual([]);
  });
});

it('clears orphaned and expired attachments before using room capacity after wake', async () => {
  const f = fixture();
  const expired = await f.connect();
  const orphan = new FixtureSocket();
  f.sockets.push(orphan);
  f.advance(900_000);
  const restarted = f.restart();

  const response = await restarted.fetch(f.request(await f.grant()));
  expect(response.ok).toBe(true);
  expect(expired.closed).toBe(1008);
  expect(expired.attachment).toBeNull();
  expect(orphan.closed).toBe(1008);
  expect(orphan.attachment).toBeNull();
  expect(f.persistence.loadSnapshot).not.toHaveBeenCalled();
  expect(f.persistence.appendUpdate).not.toHaveBeenCalled();
});

it('broadcasts presence.leave to remaining peers when an expired socket is closed', async () => {
  const f = fixture();
  const shortSocket = await f.connect(0);
  f.advance(500_000);
  const longGrant = await issueLabsAdmission(
    SERVER,
    async () => ({
      id: actor(1),
      role: 'member',
      sessionExpiresAt: 3_000,
    }),
    SECRET,
    () => 1_500_000,
    'join'
  );
  expect((await f.room.fetch(f.request(longGrant))).ok).toBe(true);
  const activePeer = f.sockets.at(-1);
  if (!activePeer) throw new Error('Expected active peer socket');
  activePeer.messages.length = 0;

  // Expire shortSocket's lease while activePeer stays valid, then trigger via message.
  f.advance(450_000);
  await f.room.webSocketMessage(shortSocket, '{"type":"presence.join"}');
  expect(shortSocket.closed).toBe(1008);
  expect(activePeer.messages).toEqual([
    {
      type: 'presence.leave',
      participant: { actorId: actor(0), role: 'member' },
    },
  ]);

  // Also sweep an expired socket during activeConnections() without a client frame from it.
  activePeer.messages.length = 0;
  const secondShort = await issueLabsAdmission(
    SERVER,
    async () => ({
      id: actor(2),
      role: 'member',
      sessionExpiresAt: 2_000,
    }),
    SECRET,
    () => 1_950_000,
    'join'
  );
  expect((await f.room.fetch(f.request(secondShort))).ok).toBe(true);
  const sweptSocket = f.sockets.at(-1);
  if (!sweptSocket) throw new Error('Expected swept socket');
  f.advance(60_000);
  await f.room.webSocketMessage(activePeer, '{"type":"presence.join"}');
  expect(sweptSocket.closed).toBe(1008);
  expect(activePeer.messages).toContainEqual({
    type: 'presence.leave',
    participant: { actorId: actor(2), role: 'member' },
  });
});
