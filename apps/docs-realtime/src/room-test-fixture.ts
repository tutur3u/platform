import { randomUUID } from 'node:crypto';
import {
  type DocsTicket,
  docsRoomKey,
  Y,
} from '@tuturuuu/realtime/documents/server';
import { vi } from 'vitest';
import type { Metadata } from './room-metadata';
import { DocsRoom } from './room';
import type { Env } from './service';

export class RoomSocket {
  static OPEN = 1;
  private attachment: unknown;
  readyState = RoomSocket.OPEN;
  send = vi.fn<(data: string) => void>();
  close = vi.fn((_code?: number, _reason?: string) => {
    this.readyState = 3;
  });

  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment() {
    return structuredClone(this.attachment);
  }

  asSocket() {
    return this as unknown as WebSocket;
  }

  events(): unknown[] {
    return this.send.mock.calls.map(([data]) => JSON.parse(data));
  }
}

export function updateFrame(id: number, update: unknown) {
  return JSON.stringify({
    type: 'broadcast',
    event: 'docs-update',
    payload: { id, update },
  });
}

export async function roomFixture(
  persisted: (updateLength: number) => Partial<Metadata> = () => ({}),
  { hasSnapshot = true } = {}
) {
  const now = Date.now();
  const scope = {
    workspace: randomUUID(),
    document: randomUUID(),
    epoch: randomUUID(),
  };
  const ticket: DocsTicket = {
    ...scope,
    aud: 'tuturuuu.docs',
    role: 'manage_documents',
    actor: randomUUID(),
    exp: Math.floor(now / 1000) + 45,
  };
  const doc = new Y.Doc();
  const snapshot = Y.encodeStateAsUpdate(doc);
  const p = new Y.XmlElement('paragraph');
  const t = new Y.XmlText();
  p.insert(0, [t]);
  doc.getXmlFragment('prosemirror').insert(0, [p]);
  t.insert(0, 'hello');
  const update = Array.from(Y.encodeStateAsUpdate(doc));
  doc.destroy();

  const meta: Metadata = {
    ...scope,
    expiresAt: now + 3_600_000,
    stopped: false,
    fenced: false,
    joins: 0,
    updates: 0,
    bytes: 0,
    cursor: 0,
    published: 0,
    checkpointAt: 0,
    ...persisted(update.length),
  };

  const data = new Map<string, unknown>([['meta', meta]]);
  if (hasSnapshot) data.set('snapshot', snapshot);
  const sockets: RoomSocket[] = [];
  let alarm: number | null = null;
  let boot: Promise<unknown>;
  const storage = {
    get: async (key: string) => structuredClone(data.get(key)),
    put: vi.fn(
      async (entries: string | Record<string, unknown>, value?: unknown) => {
        for (const [key, item] of Object.entries(
          typeof entries === 'string' ? { [entries]: value } : entries
        )) {
          data.set(key, structuredClone(item));
        }
      }
    ),
    getAlarm: async () => alarm,
    setAlarm: vi.fn(async (at: number) => {
      alarm = at;
    }),
    deleteAlarm: vi.fn(async () => {
      alarm = null;
    }),
    transaction: vi.fn(async (run: (tx: unknown) => Promise<void>) => {
      await run(storage);
    }),
  };
  const state = {
    id: { toString: () => docsRoomKey(scope) },
    storage,
    blockConcurrencyWhile(run: () => Promise<unknown>) {
      boot = run();
      return boot;
    },
    getWebSockets: () =>
      sockets.filter((socket) => socket.readyState === RoomSocket.OPEN),
    acceptWebSocket(socket: RoomSocket) {
      sockets.push(socket);
    },
  } as unknown as DurableObjectState;
  const env: Env = {
    DOCS_ROOM: {} as DurableObjectNamespace,
    DOCS_REALTIME_ENABLED: 'true',
    DOCS_REALTIME_DOCUMENT_IDS: scope.document,
    DOCS_REALTIME_API_URL: 'https://web.example',
    DOCS_REALTIME_SERVICE_SECRET: randomUUID(),
  };
  const nativeResponse = Response;
  vi.stubGlobal('WebSocket', RoomSocket);
  vi.stubGlobal(
    'WebSocketPair',
    class {
      0 = new RoomSocket();
      1 = new RoomSocket();
    }
  );
  // Node's Response constructor rejects Cloudflare's 101 status.
  vi.stubGlobal(
    'Response',
    class extends nativeResponse {
      private readonly upgrade: boolean;

      constructor(body?: BodyInit | null, init?: ResponseInit) {
        const upgrade = init?.status === 101;
        super(body, upgrade ? { ...init, status: 200 } : init);
        this.upgrade = upgrade;
      }

      override get status() {
        return this.upgrade ? 101 : super.status;
      }
    }
  );

  async function restart() {
    const room = new DocsRoom(state, env);
    await boot;
    return room;
  }

  function request(operation: string, expiry = ticket.exp) {
    return new Request(
      `https://room.example/${operation}/${docsRoomKey(scope)}`,
      {
        headers: {
          'x-docs-ticket': JSON.stringify({ ...ticket, exp: expiry }),
        },
      }
    );
  }

  return {
    room: await restart(),
    request,
    restart,
    sockets,
    update,
    snapshot,
    storage,
    async persistedMeta() {
      return (await storage.get('meta')) as Metadata;
    },
    async fireAlarm(room: DocsRoom) {
      // The runtime consumes the scheduled alarm before calling the handler.
      alarm = null;
      await room.alarm();
    },
  };
}
