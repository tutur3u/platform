import assert from 'node:assert/strict';
import { Y } from '../../../packages/realtime/src/collaboration/index';
import { verifyRealtimePayload } from '../../../packages/realtime/src/core/token';
import { richTextDocumentContent } from '../../../packages/realtime/src/documents/server';
import { ChannelRoomDurableObject } from './channel-room-do';

/**
 * A meeting document room with a fake clock, storage, sockets and the
 * workspace Document it saves to, shared by the end-of-meeting save suites.
 */
const SECRET = 'disposable-end-flush-secret';
export const TOPIC = 'meeting-document-end-flush-fixture';
export const TAB_TOPIC = `meeting-document-${crypto.randomUUID()}-${crypto.randomUUID()}`;
export const START = 1_900_000_000_000;
/** End saves skip the editing throttle, so the room keeps them this far apart. */
export const END_SAVE_GAP = 2_000;

type Content = { content?: { content?: { text?: string }[] }[] };
const textOf = (content: Content | null) =>
  (content?.content ?? [])
    .flatMap((block) => block.content ?? [])
    .map((node) => node.text ?? '')
    .join('');

/**
 * The workspace Document as Docs reads it. Checkpoints follow the rules of
 * `private.checkpoint_meeting_document`: a stale version conflicts, an equal
 * version with another hash conflicts, and content edited outside the room
 * since the last checkpoint conflicts. `staleWithoutWrite` answers a stale
 * version as a definition that returns the stored revision without writing.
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
    /** The content hash each checkpoint request carried. */
    hashes: [] as string[],
    /** The status the platform answered each checkpoint request with. */
    statuses: [] as number[],
    conflicts: 0,
    down: false,
    staleWithoutWrite: false,
    /** Whether each checkpoint request got a stale answer without a write. */
    staleAnswers: [] as boolean[],
    lastStale: false,
    /** Runs while a checkpoint request is in flight. */
    during: null as null | (() => void | Promise<void>),
    async checkpoint(init?: RequestInit) {
      this.lastStale = false;
      const response = await this.answer(init);
      this.statuses.push(response.status);
      this.staleAnswers.push(this.lastStale);
      return response;
    },
    async answer(init?: RequestInit) {
      this.requests++;
      this.times.push(Date.now());
      this.hashes.push(
        (JSON.parse(String(init?.body)) as { hash: string }).hash
      );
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
      if (version < db.revision) {
        this.lastStale = this.staleWithoutWrite;
        if (this.staleWithoutWrite)
          return Response.json({ revision: db.revision });
        this.conflicts++;
        return new Response(null, { status: 409 });
      }
      if (
        version === db.revision &&
        db.checkpointHash &&
        db.checkpointHash !== body.hash
      ) {
        this.conflicts++;
        return new Response(null, { status: 409 });
      }
      if (db.checkpointHash === body.hash)
        return Response.json({ revision: db.revision });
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
    /** Docs restoring the last checkpointed version, which clears the conflict. */
    docsRestore() {
      db.content = db.checkpointContent;
    },
  };
}

/**
 * `storageTicks` delays each alarm read by that many microtask turns, as
 * storage latency would, so overlapping alarm updates can interleave.
 * `document: false` starts a plain channel room with no meeting document.
 */
export function fixture(
  topic = TOPIC,
  { storageTicks = 0, document = true } = {}
) {
  let now = START;
  const values = new Map<string, any>();
  const client = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText('Agenda')]);
  client.getXmlFragment('prosemirror').insert(0, [paragraph]);
  const initial = Y.encodeStateAsUpdate(client);
  values.set('document', initial);
  if (document)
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
  /** Each alarm write: the new deadline and the alarm stored before it. */
  const alarmWrites: { at: number; before: number | null }[] = [];
  let failPut: null | ((key: string | Record<string, unknown>) => boolean) =
    null;
  const sockets: any[] = [];
  const pending: Promise<unknown>[] = [];
  const state = {
    storage: {
      async get(key: string) {
        return structuredClone(values.get(key));
      },
      async put(key: string | Record<string, unknown>, value?: unknown) {
        if (failPut?.(key)) {
          failPut = null;
          throw new Error('Storage write failed');
        }
        if (typeof key === 'string') values.set(key, structuredClone(value));
        else
          for (const [name, entry] of Object.entries(key))
            values.set(name, structuredClone(entry));
      },
      async getAlarm() {
        for (let tick = 0; tick < storageTicks; tick++) await Promise.resolve();
        return alarmAt;
      },
      async setAlarm(at: number) {
        setAlarms++;
        alarmWrites.push({ at, before: alarmAt });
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
    /** The next storage write that `matches` fails once, as a storage error would. */
    failNextPut(matches: (key: string | Record<string, unknown>) => boolean) {
      failPut = matches;
    },
    setAlarms: () => setAlarms,
    alarmWrites,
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
