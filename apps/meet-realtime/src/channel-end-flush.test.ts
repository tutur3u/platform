import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Y } from '../../../packages/realtime/src/collaboration/index';
import { verifyRealtimePayload } from '../../../packages/realtime/src/core/token';
import { richTextDocumentContent } from '../../../packages/realtime/src/documents/server';
import {
  ChannelRoomDurableObject,
  FINAL_SAVE_ATTEMPTS,
  FINAL_SAVE_WINDOW_MS,
} from './channel-room-do';

const SECRET = 'disposable-end-flush-secret';
const TOPIC = 'meeting-document-end-flush-fixture';
const TAB_TOPIC = `meeting-document-${crypto.randomUUID()}-${crypto.randomUUID()}`;
const START = 1_900_000_000_000;
/** End saves skip the editing throttle, so the room keeps them this far apart. */
const END_SAVE_GAP = 2_000;

type Content = { content?: { content?: { text?: string }[] }[] };
const textOf = (content: Content | null) =>
  (content?.content ?? [])
    .flatMap((block) => block.content ?? [])
    .map((node) => node.text ?? '')
    .join('');

/**
 * The workspace Document as Docs reads it. Checkpoints follow the rules of
 * `private.checkpoint_meeting_document`: a stale version is accepted without
 * a write, an equal version with another hash conflicts, and content edited
 * outside the room since the last checkpoint conflicts.
 */
function workspaceDocument(initial: Uint8Array) {
  const seeded = richTextDocumentContent(initial) as Content;
  const db = {
    revision: 0,
    checkpointHash: null as string | null,
    checkpointContent: JSON.stringify(seeded),
    content: JSON.stringify(seeded),
  };
  return {
    db,
    requests: 0,
    /** When each checkpoint request arrived. */
    times: [] as number[],
    conflicts: 0,
    down: false,
    /** Runs while a checkpoint request is in flight. */
    during: null as null | (() => void | Promise<void>),
    async checkpoint(init?: RequestInit) {
      this.requests++;
      this.times.push(Date.now());
      const during = this.during;
      this.during = null;
      await during?.();
      if (this.down) return new Response(null, { status: 503 });
      const token = new Headers(init?.headers)
        .get('Authorization')
        ?.replace('Bearer ', '');
      const { version } = verifyRealtimePayload(token ?? '', SECRET) as {
        version: number;
      };
      const body = JSON.parse(String(init?.body)) as {
        state: number[];
        hash: string;
      };
      if (version < db.revision) return Response.json({});
      if (
        version === db.revision &&
        db.checkpointHash &&
        db.checkpointHash !== body.hash
      ) {
        this.conflicts++;
        return new Response(null, { status: 409 });
      }
      if (db.checkpointHash === body.hash) return Response.json({});
      if (db.content !== db.checkpointContent) {
        this.conflicts++;
        return new Response(null, { status: 409 });
      }
      const content = JSON.stringify(
        richTextDocumentContent(Uint8Array.from(body.state))
      );
      Object.assign(db, {
        content,
        checkpointContent: content,
        checkpointHash: body.hash,
        revision: version,
      });
      return Response.json({ revision: version });
    },
    /** Docs opening the meeting's workspace Document. */
    docsRead() {
      return textOf(JSON.parse(db.content) as Content);
    },
    /** Docs autosave, which has no meeting guard. */
    docsAutosave() {
      const content = JSON.parse(db.content) as Content;
      content.content?.push({ content: [] });
      db.content = JSON.stringify(content);
    },
  };
}

function fixture(topic = TOPIC) {
  let now = START;
  const values = new Map<string, any>();
  const client = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText('Agenda')]);
  client.getXmlFragment('prosemirror').insert(0, [paragraph]);
  const initial = Y.encodeStateAsUpdate(client);
  values.set('document', initial);
  values.set('metadata', {
    topic,
    ownerId: 'owner',
    documentId: 'document',
    checkpointAt: 0,
    version: 0,
  });
  const platform = workspaceDocument(initial);
  let alarmAt: number | null = null;
  let setAlarms = 0;
  const sockets: any[] = [];
  const pending: Promise<unknown>[] = [];
  const state = {
    storage: {
      async get(key: string) {
        return structuredClone(values.get(key));
      },
      async put(key: string | Record<string, unknown>, value?: unknown) {
        if (typeof key === 'string') values.set(key, structuredClone(value));
        else
          for (const [name, entry] of Object.entries(key))
            values.set(name, structuredClone(entry));
      },
      async getAlarm() {
        return alarmAt;
      },
      async setAlarm(at: number) {
        setAlarms++;
        alarmAt = at;
      },
    },
    acceptWebSocket: (socket: any) => sockets.push(socket),
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
  };
  const nativeNow = Date.now;
  const nativeFetch = globalThis.fetch;
  Date.now = () => now;
  globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
    platform.checkpoint(init)) as typeof fetch;
  const start = () =>
    new ChannelRoomDurableObject(
      state as never,
      { MEET_REALTIME_TOKEN_SECRET: SECRET } as never
    );
  let room = start();
  /** A hibernatable socket as the runtime lists it; closing it marks it CLOSED. */
  const socketWith = (initial: unknown) => {
    let attachment = initial;
    return {
      readyState: 1,
      serializeAttachment: (value: unknown) => {
        attachment = value;
      },
      deserializeAttachment: () => attachment,
      send() {},
      close() {
        this.readyState = 3;
      },
    };
  };
  const ticket = (role: string, ttlSeconds: number) => ({
    kind: 'join',
    topic,
    userId: 'owner',
    ownerId: 'owner',
    documentId: 'document',
    role,
    exp: Math.floor(now / 1000) + ttlSeconds,
  });
  return {
    get room() {
      return room;
    },
    platform,
    values,
    sockets,
    alarmAt: () => alarmAt,
    setAlarms: () => setAlarms,
    advance(ms: number) {
      now += ms;
    },
    /** Settles work the room handed to `waitUntil`. */
    async flush() {
      await Promise.all(pending.splice(0));
    },
    /** The runtime evicts the room; a new instance starts from storage. */
    async restart() {
      room = start();
      await Promise.all(pending.splice(0));
    },
    editor(ttlSeconds = 60, role = 'editor') {
      const socket = socketWith({
        ticket: { ...ticket(role, ttlSeconds), userId: crypto.randomUUID() },
        id: crypto.randomUUID(),
        self: false,
        presence: null,
        windowAt: now,
        count: 0,
      });
      sockets.push(socket);
      return socket;
    },
    /** A browser connecting through the Worker with a fresh join ticket. */
    async join(role = 'editor', ttlSeconds = 300) {
      const nativePair = (globalThis as any).WebSocketPair;
      const NativeResponse = globalThis.Response;
      (globalThis as any).WebSocketPair = class {
        0 = {};
        1 = socketWith(null);
      };
      globalThis.Response = class extends NativeResponse {
        constructor(body?: BodyInit | null, init?: ResponseInit) {
          super(body, {
            ...init,
            status: init?.status === 101 ? 200 : init?.status,
          });
        }
      } as typeof Response;
      try {
        const response = await room.fetch(
          new Request('https://fixture.invalid', {
            headers: {
              Upgrade: 'websocket',
              'x-channel-ticket': JSON.stringify(ticket(role, ttlSeconds)),
            },
          })
        );
        assert.equal(response.status, 200);
        await Promise.all(pending.splice(0));
      } finally {
        (globalThis as any).WebSocketPair = nativePair;
        globalThis.Response = NativeResponse;
      }
      return sockets.at(-1);
    },
    /** Text typed by `socket`, sent as the browser provider sends it. */
    type(socket: unknown, text: string) {
      const before = Y.encodeStateVector(client);
      const node = (
        client.getXmlFragment('prosemirror').get(0) as Y.XmlElement
      ).get(0) as Y.XmlText;
      node.insert(node.length, text);
      room.webSocketMessage(
        socket as WebSocket,
        JSON.stringify({
          type: 'broadcast',
          event: 'message',
          payload: Array.from(Y.encodeStateAsUpdate(client, before)),
        })
      );
    },
    /** The browser closes its socket; `keepListed` models a closing socket the runtime still lists. */
    leave(socket: unknown, keepListed = false) {
      room.webSocketClose(socket as WebSocket);
      if (!keepListed) sockets.splice(sockets.indexOf(socket), 1);
    },
    /** Runs the room's alarm whenever it is due, up to `ms` from now. */
    async runFor(ms: number, afterAlarm?: () => void) {
      const end = now + ms;
      await Promise.all(pending.splice(0));
      while (alarmAt !== null && alarmAt <= end) {
        now = Math.max(now, alarmAt);
        alarmAt = null;
        await room.alarm();
        await Promise.all(pending.splice(0));
        afterAlarm?.();
      }
      now = Math.max(now, end);
    },
    close() {
      Date.now = nativeNow;
      globalThis.fetch = nativeFetch;
      client.destroy();
    },
  };
}

test('the last editor leaving saves the final content to the workspace Document within seconds', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' and owners');
    await f.runFor(2_000);
    assert.equal(f.platform.docsRead(), 'Agenda and owners');
    // The meeting's last words; a moment later the host ends the meeting.
    f.advance(1_000);
    f.type(socket, ': ship Friday');
    await f.runFor(1_500);
    assert.equal(f.platform.docsRead(), 'Agenda and owners');
    f.leave(socket);
    await f.runFor(2_000);
    assert.equal(f.platform.docsRead(), 'Agenda and owners: ship Friday');
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('backup failures while the meeting ran do not delay the save at the end', async () => {
  const f = fixture();
  try {
    const socket = f.editor(600);
    f.platform.down = true;
    f.type(socket, ' draft');
    // Four failed checkpoints back off to a minute between attempts.
    await f.runFor(150_000);
    assert.ok(f.platform.requests >= 4);
    f.platform.down = false;
    f.type(socket, ' final');
    f.leave(socket);
    await f.runFor(2_000);
    assert.equal(f.platform.docsRead(), 'Agenda draft final');
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
  } finally {
    f.close();
  }
});

test('Docs opened right after the meeting ends shows the final content, and its autosave keeps it', async () => {
  const f = fixture();
  try {
    const host = f.editor();
    const guest = f.editor();
    f.type(host, ' notes');
    await f.runFor(2_000);
    f.advance(500);
    f.type(guest, ' and decisions');
    f.leave(guest);
    f.type(host, ' signed off');
    f.leave(host);
    // Someone opens the meeting's Document in Docs two seconds later.
    await f.runFor(2_000);
    assert.equal(
      f.platform.docsRead(),
      'Agenda notes and decisions signed off'
    );
    f.platform.docsAutosave();
    await f.runFor(3_600_000);
    assert.equal(
      f.platform.docsRead(),
      'Agenda notes and decisions signed off'
    );
    assert.equal(f.platform.conflicts, 0);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('a save failing as the last editor closes is retried as the final save at once', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' first');
    f.platform.down = true;
    // The runtime may still list the closing socket until this alarm ends.
    f.platform.during = () => f.leave(socket, true);
    await f.runFor(1_000, () => {
      f.sockets.splice(0);
      f.platform.down = false;
    });
    assert.equal(f.platform.docsRead(), 'Agenda first');
    assert.equal(f.platform.requests, 2);
  } finally {
    f.close();
  }
});

test("a save failing as the last editor's ticket lapses is retried as the final save at once", async () => {
  const f = fixture();
  try {
    const socket = f.editor(2);
    f.type(socket, ' first');
    f.platform.down = true;
    // An ended meeting refuses ticket refreshes; this one lapses mid-save.
    f.platform.during = () => f.advance(2_000);
    await f.runFor(1_000);
    f.platform.down = false;
    await f.runFor(1_000);
    assert.equal(f.platform.docsRead(), 'Agenda first');
    assert.equal(f.platform.requests, 2);
  } finally {
    f.close();
  }
});

test('editors joining and leaving without new content spend no saves', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    f.leave(socket);
    await f.runFor(2_000);
    const requests = f.platform.requests;
    for (let i = 0; i < 20; i++) {
      f.leave(f.editor());
      await f.runFor(1_000);
    }
    assert.equal(f.platform.requests, requests);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('twenty leave and rejoin cycles with new content keep end saves apart and end with no alarm', async () => {
  const f = fixture();
  try {
    const closes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const socket = await f.join();
      f.type(socket, ` ${i}`);
      await f.flush();
      const before = f.setAlarms();
      f.leave(socket);
      await f.flush();
      closes.push(f.setAlarms() - before);
      await f.runFor(500);
    }
    await f.runFor(10_000);
    assert.ok(closes.every((count) => count <= 1));
    const { times } = f.platform;
    assert.ok(times.length <= 20);
    for (let i = 1; i < times.length; i++)
      assert.ok(times[i]! - times[i - 1]! >= END_SAVE_GAP);
    assert.match(f.platform.docsRead(), / 0 1 2 .* 18 19$/);
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
    assert.equal(f.values.get('metadata').checkpointRetry, undefined);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('while the platform fails, twenty rejoins cannot add final-save attempts', async () => {
  const f = fixture();
  try {
    f.platform.down = true;
    for (let i = 0; i < 20; i++) {
      const socket = await f.join();
      f.type(socket, ` ${i}`);
      f.leave(socket);
      await f.runFor(500);
    }
    await f.runFor(FINAL_SAVE_WINDOW_MS + 60_000);
    assert.equal(f.platform.requests, FINAL_SAVE_ATTEMPTS);
    assert.equal(f.values.get('metadata').checkpointStatus, 'unsaved');
    assert.equal(f.alarmAt(), null);
    // The room keeps the content; an editor back in the room saves it.
    f.platform.down = false;
    const socket = await f.join();
    f.type(socket, ' back');
    await f.runFor(120_000);
    assert.match(f.platform.docsRead(), / 19 back$/);
    assert.equal(f.values.get('metadata').checkpointRetry, undefined);
  } finally {
    f.close();
  }
});

test('the end-save gap holds across an eviction', async () => {
  const f = fixture();
  try {
    let stored: number | undefined;
    // The runtime may evict the room while the request is in flight.
    f.platform.during = () => {
      stored = f.values.get('metadata').endSaveAt;
    };
    const first = await f.join();
    f.type(first, ' one');
    f.leave(first);
    await f.runFor(100);
    assert.equal(f.platform.requests, 1);
    assert.equal(stored, f.platform.times[0]);
    await f.restart();
    const second = await f.join();
    f.type(second, ' two');
    f.leave(second);
    await f.runFor(END_SAVE_GAP - 200);
    assert.equal(f.platform.requests, 1);
    await f.runFor(1_000);
    assert.equal(f.platform.requests, 2);
    assert.equal(f.platform.docsRead(), 'Agenda one two');
  } finally {
    f.close();
  }
});

test('a viewer leaving after the end save arms no alarm and spends no save', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    f.leave(socket);
    await f.runFor(2_000);
    const requests = f.platform.requests;
    const viewer = f.editor(60, 'viewer');
    const alarms = f.setAlarms();
    f.leave(viewer);
    await f.runFor(60_000);
    assert.equal(f.setAlarms(), alarms);
    assert.equal(f.platform.requests, requests);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('a closed editor socket the runtime still lists does not hold back the end save', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    await f.runFor(1_500);
    assert.equal(f.platform.requests, 1);
    f.type(socket, ' and closed');
    f.leave(socket, true);
    await f.runFor(END_SAVE_GAP);
    assert.equal(f.platform.docsRead(), 'Agenda saved and closed');
    await f.runFor(120_000);
    assert.equal(f.platform.requests, 2);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('an editor rejoining after the end save spends no save without new content', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    f.leave(socket);
    await f.runFor(2_000);
    for (let i = 0; i < 5; i++) {
      f.leave(await f.join());
      await f.runFor(1_000);
    }
    assert.equal(f.platform.requests, 1);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('a tab room arms no alarm when its last editor leaves', async () => {
  const f = fixture(TAB_TOPIC);
  try {
    const socket = f.editor();
    f.type(socket, ' tab notes');
    await f.flush();
    const alarms = f.setAlarms();
    f.leave(socket);
    await f.flush();
    assert.equal(f.setAlarms(), alarms);
    await f.runFor(120_000);
    assert.equal(f.platform.requests, 0);
  } finally {
    f.close();
  }
});
