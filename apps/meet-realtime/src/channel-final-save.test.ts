import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Y } from '../../../packages/realtime/src/collaboration/index';
import {
  ChannelRoomDurableObject,
  FINAL_SAVE_ATTEMPTS,
  FINAL_SAVE_DELAYS_MS,
} from './channel-room-do';

const TOPIC = 'meeting-document-fixture';

/** A room with saved content, an editor socket and a scripted provider. */
function fixture() {
  let now = 1_900_000_000_000;
  const values = new Map<string, any>();
  const saved = new Y.Doc();
  saved.getText('content').insert(0, 'saved agenda');
  values.set('document', Y.encodeStateAsUpdate(saved));
  values.set('metadata', {
    topic: TOPIC,
    ownerId: 'owner',
    documentId: 'document',
    checkpointAt: 0,
    version: 0,
  });
  let alarmAt: number | null = null;
  const storage = {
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
  };
  const sockets: any[] = [];
  const pending: Promise<unknown>[] = [];
  const state = {
    storage,
    acceptWebSocket: (socket: any) => sockets.push(socket),
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (run: () => Promise<void>) => run(),
  };
  const responses: number[] = [];
  const bodies: string[] = [];
  const nativeNow = Date.now;
  const nativeFetch = globalThis.fetch;
  Date.now = () => now;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return new Response(null, { status: responses.shift() ?? 503 });
  }) as typeof fetch;
  const editor = () => {
    let attachment: any = {
      ticket: {
        kind: 'join',
        topic: TOPIC,
        userId: 'editor',
        ownerId: 'owner',
        documentId: 'document',
        role: 'editor',
        exp: Math.floor(now / 1000) + 300,
      },
      id: 'socket',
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
  };
  const savedText = (body: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Uint8Array.from(JSON.parse(body).state));
    const text = doc.getText('content').toString();
    doc.destroy();
    return text;
  };
  return {
    values,
    bodies,
    sockets,
    responses,
    savedText,
    alarmAt: () => alarmAt,
    room: () =>
      new ChannelRoomDurableObject(
        state as never,
        { MEET_REALTIME_TOKEN_SECRET: 'disposable-fixture-secret' } as never
      ),
    editor,
    /** One edit typed by `socket`, as the browser provider sends it. */
    edit(room: ChannelRoomDurableObject, socket: unknown, text: string) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, values.get('document'));
      const before = Y.encodeStateVector(doc);
      doc.getText('content').insert(doc.getText('content').length, text);
      const update = Y.encodeStateAsUpdate(doc, before);
      doc.destroy();
      room.webSocketMessage(
        socket as WebSocket,
        JSON.stringify({
          type: 'broadcast',
          event: 'message',
          payload: Array.from(update),
        })
      );
    },
    leave(socket: unknown) {
      sockets.splice(sockets.indexOf(socket), 1);
    },
    /** Runs the room's alarm whenever it is due, up to `ms` from now. */
    async runFor(room: ChannelRoomDurableObject, ms: number) {
      const end = now + ms;
      await Promise.all(pending.splice(0));
      while (alarmAt !== null && alarmAt <= end) {
        now = Math.max(now, alarmAt);
        alarmAt = null;
        await room.alarm();
      }
      now = end;
    },
    async settle() {
      await Promise.all(pending.splice(0));
    },
    close() {
      Date.now = nativeNow;
      globalThis.fetch = nativeFetch;
    },
  };
}

test('an edit lands, everyone leaves, the room ends and the final save stores it', async () => {
  const f = fixture();
  try {
    const room = f.room();
    await f.settle();
    const socket = f.editor();
    // The workspace backup is down while the meeting runs.
    f.responses.push(503, 503, 503, 503);
    f.edit(room, socket, ' and the final decision');
    await f.runFor(room, 5 * 60_000);
    assert.ok(f.bodies.length >= 3);
    // Everyone leaves; the backup recovers.
    f.leave(socket);
    f.responses.length = 0;
    f.responses.push(200);
    const before = f.bodies.length;
    await f.runFor(room, FINAL_SAVE_DELAYS_MS[0]! + 60_000);
    assert.equal(f.bodies.length, before + 1);
    assert.equal(
      f.savedText(f.bodies.at(-1)!),
      'saved agenda and the final decision'
    );
    const metadata = f.values.get('metadata');
    assert.equal(metadata.checkpointStatus, 'saved');
    assert.equal(metadata.checkpointRetry, undefined);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('the final save outlasts a provider outage longer than two minutes', async () => {
  const f = fixture();
  try {
    const room = f.room();
    await f.settle();
    const socket = f.editor();
    f.responses.push(200);
    f.edit(room, socket, ' draft');
    await f.runFor(room, 2_000);
    f.leave(socket);
    f.edit(room, f.editor(), ' last line');
    f.leave(f.sockets[0]);
    // Three failed final attempts, then the provider answers.
    f.responses.push(503, 503, 503, 200);
    await f.runFor(room, 20 * 60_000);
    assert.equal(f.savedText(f.bodies.at(-1)!), 'saved agenda draft last line');
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
  } finally {
    f.close();
  }
});

test('a final save that keeps failing stops after its budget and keeps the edits as unsaved', async () => {
  const f = fixture();
  try {
    const room = f.room();
    await f.settle();
    const socket = f.editor();
    f.edit(room, socket, ' kept');
    f.leave(socket);
    await f.runFor(room, 3 * 3_600_000);
    assert.equal(f.bodies.length, FINAL_SAVE_ATTEMPTS);
    const metadata = f.values.get('metadata');
    assert.equal(metadata.checkpointStatus, 'unsaved');
    assert.equal(metadata.checkpointRetry.attempts, FINAL_SAVE_ATTEMPTS);
    assert.equal(f.alarmAt(), null);
    // Restarts and stray alarms after the stop fence do no work.
    for (let i = 0; i < 20; i++) await f.room().alarm();
    assert.equal(f.bodies.length, FINAL_SAVE_ATTEMPTS);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, f.values.get('document'));
    assert.equal(doc.getText('content').toString(), 'saved agenda kept');
    doc.destroy();
  } finally {
    f.close();
  }
});

test('a conflict stops the final save at once and keeps the edits', async () => {
  const f = fixture();
  try {
    const room = f.room();
    await f.settle();
    const socket = f.editor();
    f.edit(room, socket, ' kept');
    f.leave(socket);
    f.responses.push(409);
    await f.runFor(room, 3_600_000);
    assert.equal(f.bodies.length, 1);
    assert.equal(f.values.get('metadata').checkpointStatus, 'conflict');
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('the document read reports whether the room still holds unsaved edits', async () => {
  const f = fixture();
  try {
    const room = f.room();
    await f.settle();
    const socket = f.editor();
    f.edit(room, socket, ' kept');
    f.leave(socket);
    await f.runFor(room, 3 * 3_600_000);
    const response = await f.room().fetch(
      new Request('https://fixture.invalid/channels/document', {
        headers: {
          'x-channel-ticket': JSON.stringify({
            kind: 'document',
            topic: TOPIC,
            ownerId: 'owner',
            documentId: 'document',
            userId: 'ops',
            role: 'viewer',
            exp: Math.floor(Date.now() / 1000) + 60,
          }),
        },
      })
    );
    const body = (await response.json()) as {
      checkpoint?: { status: string };
    };
    assert.equal(body.checkpoint?.status, 'unsaved');
  } finally {
    f.close();
  }
});
