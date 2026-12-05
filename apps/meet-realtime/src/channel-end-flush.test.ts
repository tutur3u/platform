import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Y } from '../../../packages/realtime/src/collaboration/index';
import { verifyRealtimePayload } from '../../../packages/realtime/src/core/token';
import { richTextDocumentContent } from '../../../packages/realtime/src/documents/server';
import { ChannelRoomDurableObject } from './channel-room-do';

const SECRET = 'disposable-end-flush-secret';
const TOPIC = 'meeting-document-end-flush-fixture';
const START = 1_900_000_000_000;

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
    conflicts: 0,
    down: false,
    /** Runs while a checkpoint request is in flight. */
    during: null as null | (() => void | Promise<void>),
    async checkpoint(init?: RequestInit) {
      this.requests++;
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

function fixture() {
  let now = START;
  const values = new Map<string, any>();
  const client = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText('Agenda')]);
  client.getXmlFragment('prosemirror').insert(0, [paragraph]);
  const initial = Y.encodeStateAsUpdate(client);
  values.set('document', initial);
  values.set('metadata', {
    topic: TOPIC,
    ownerId: 'owner',
    documentId: 'document',
    checkpointAt: 0,
    version: 0,
  });
  const platform = workspaceDocument(initial);
  let alarmAt: number | null = null;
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
  const room = new ChannelRoomDurableObject(
    state as never,
    { MEET_REALTIME_TOKEN_SECRET: SECRET } as never
  );
  return {
    room,
    platform,
    values,
    sockets,
    alarmAt: () => alarmAt,
    advance(ms: number) {
      now += ms;
    },
    editor(ttlSeconds = 60) {
      let attachment: any = {
        ticket: {
          kind: 'join',
          topic: TOPIC,
          userId: crypto.randomUUID(),
          ownerId: 'owner',
          documentId: 'document',
          role: 'editor',
          exp: Math.floor(now / 1000) + ttlSeconds,
        },
        id: crypto.randomUUID(),
        self: false,
        presence: null,
        windowAt: now,
        count: 0,
      };
      const socket = {
        serializeAttachment: (value: unknown) => {
          attachment = value;
        },
        deserializeAttachment: () => attachment,
        send() {},
        close() {},
      };
      sockets.push(socket);
      return socket;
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
