import {
  type LabsAdmission,
  labsRoomName,
  verifyLabsAdmission,
} from './labs-admission.ts';
import {
  type LabsClientFrame,
  MAX_LABS_SNAPSHOT_BASE64,
  readLabsFrame,
} from './labs-protocol.ts';

export const MAX_LABS_ROOM_PLAYERS = 64;
export const MAX_FRAMES_PER_SECOND = 10;
export const LABS_ROOM_PATH = '/labs/room';
export const LABS_STOP_PATH = '/labs/room/stop';
const STOP_KEY = 'labs:stopped:v1';
const MAX_PENDING_SYNCS = 8;

type Socket = {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  send(value: string): void;
  close(code: number, reason: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
};
type ObjectId = { toString(): string };
type Context = {
  id: ObjectId;
  storage: {
    get(key: string): Promise<unknown>;
    put(key: string, value: boolean): Promise<void>;
  };
  acceptWebSocket(socket: Socket): void;
  getWebSockets(): Socket[];
};
type Participant = Pick<LabsAdmission, 'actorId' | 'role'>;
type Connection = {
  serverId: string;
  leaseUntil: number;
  participant: Participant;
  frameTimes: number[];
};

export type LabsPersistence = {
  /** Return a bounded authoritative Yjs snapshot, scoped to the admitted server. */
  loadSnapshot(scope: { serverId: string; actorId: string }): Promise<{
    opSeq: string;
    state: string | null;
  }>;
  /** Recheck write access and validate/materialize the Yjs update transactionally before acknowledging it. */
  appendUpdate(input: {
    serverId: string;
    actorId: string;
    update: Uint8Array;
  }): Promise<{
    opSeq: string;
  }>;
};

type Env = {
  WORLDS_LABS_ORIGIN?: string;
  WORLDS_LABS_ADMISSION_SECRET?: string;
  WORLDS_LABS_STOP_SECRET?: string;
  WORLDS_LABS_ROOMS: { idFromName(name: string): ObjectId };
  WORLDS_LABS_PERSISTENCE: LabsPersistence;
};

function upgrade() {
  const { WebSocketPair } = globalThis as typeof globalThis & {
    WebSocketPair: new () => { 0: WebSocket; 1: Socket };
  };
  const { 0: client, 1: server } = new WebSocketPair();
  const options = { status: 101, webSocket: client };
  return { server, response: new Response(null, options) };
}

function reject(status: number) {
  return new Response(null, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function attachment(socket: Socket) {
  // Only this object writes WebSocket attachments. Their shape is stable across hibernation.
  return socket.deserializeAttachment() as Connection | null | undefined;
}

function send(socket: Socket, encoded: string) {
  if (socket.readyState !== 1) return;
  try {
    if ((socket.bufferedAmount ?? 0) > MAX_LABS_SNAPSHOT_BASE64) {
      socket.close(1013, 'Client is too slow');
      return;
    }
    socket.send(encoded);
  } catch {
    socket.close(1011, 'Send failed');
  }
}

export function createLabsRoom(options = { clock: Date.now, upgrade }) {
  return class LabsRoom {
    private readonly initialized: Promise<void>;
    private stopped = false;
    private stopWrite?: Promise<void>;
    private readonly pendingSyncs = new Set<Socket>();
    private syncTail = Promise.resolve();

    constructor(
      private readonly ctx: Context,
      private readonly env: Env
    ) {
      this.initialized = ctx.storage.get(STOP_KEY).then((value) => {
        this.stopped = value !== undefined && value !== false;
        if (this.stopped) {
          this.stopWrite = Promise.resolve();
          this.closeStoppedSockets();
        }
      });
    }

    private closeStoppedSockets() {
      for (const socket of this.ctx.getWebSockets()) {
        if (socket.readyState === 1) socket.close(1001, 'Labs room stopped');
      }
    }

    // Only an operator grant for this room reaches this handler.
    private async stop() {
      this.stopped = true;
      this.stopWrite ??= this.ctx.storage.put(STOP_KEY, true).catch((error) => {
        this.stopWrite = undefined;
        throw error;
      });
      this.closeStoppedSockets();
      await this.stopWrite;
    }

    private owns(serverId: string) {
      return (
        this.ctx.id.toString() ===
        this.env.WORLDS_LABS_ROOMS.idFromName(labsRoomName(serverId)).toString()
      );
    }

    private isActive(
      socket: Socket,
      connection: Connection,
      now = options.clock()
    ) {
      return (
        !this.stopped &&
        socket.readyState === 1 &&
        connection.leaseUntil * 1000 > now
      );
    }

    private activeConnections() {
      const now = options.clock();
      const active: { socket: Socket; connection: Connection }[] = [];
      const expired: Connection[] = [];
      for (const socket of this.ctx.getWebSockets()) {
        if (socket.readyState !== 1) continue;
        const connection = attachment(socket);
        if (connection && this.isActive(socket, connection, now)) {
          active.push({ socket, connection });
          continue;
        }
        if (connection) expired.push(connection);
        socket.serializeAttachment(null);
        socket.close(1008, 'Labs admission ended');
      }
      if (!this.stopped && expired.length > 0) {
        for (const connection of expired) {
          const encoded = JSON.stringify({
            type: 'presence.leave',
            participant: connection.participant,
          });
          for (const { socket } of active) send(socket, encoded);
        }
      }
      return active;
    }

    private broadcast(event: object) {
      if (this.stopped) return;
      const encoded = JSON.stringify(event);
      for (const { socket } of this.activeConnections()) send(socket, encoded);
    }

    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const isStop = url.pathname === LABS_STOP_PATH;
      if (!isStop && url.pathname !== LABS_ROOM_PATH) return reject(404);
      if (url.search) return reject(400);
      await this.initialized;
      if (isStop) {
        if (request.method !== 'POST') return reject(405);
      } else {
        if (this.stopped) return reject(503);
        if (
          request.method !== 'GET' ||
          request.headers.get('upgrade')?.toLowerCase() !== 'websocket'
        )
          return reject(426);
        if (
          !this.env.WORLDS_LABS_ORIGIN ||
          request.headers.get('origin') !== this.env.WORLDS_LABS_ORIGIN
        )
          return reject(403);
      }

      const secret = isStop
        ? this.env.WORLDS_LABS_STOP_SECRET
        : this.env.WORLDS_LABS_ADMISSION_SECRET;
      if (!secret) return reject(503);
      const token = request.headers
        .get('authorization')
        ?.match(/^Bearer ([A-Za-z0-9_.-]{1,1024})$/)?.[1];
      if (!token) return reject(401);
      const grant = await verifyLabsAdmission(
        token,
        secret,
        options.clock,
        isStop ? 'stop' : 'join'
      );
      if (this.stopped && !isStop) return reject(503);
      if (!grant) return reject(401);
      if (!this.owns(grant.serverId)) return reject(403);
      if (isStop) {
        await this.stop();
        return reject(204);
      }

      const entries = this.activeConnections();
      if (
        entries.some(
          ({ connection }) => connection.participant.actorId === grant.actorId
        )
      )
        return reject(409);
      if (entries.length >= MAX_LABS_ROOM_PLAYERS) return reject(429);

      const { server, response } = options.upgrade();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        serverId: grant.serverId,
        leaseUntil: grant.leaseUntil,
        participant: { actorId: grant.actorId, role: grant.role },
        frameTimes: [],
      } satisfies Connection);
      return response;
    }

    async webSocketMessage(socket: Socket, raw: string | ArrayBuffer) {
      await this.initialized;
      if (this.stopped || socket.readyState !== 1) return;
      const connection = attachment(socket);
      const now = options.clock();
      if (!connection || !this.isActive(socket, connection, now)) {
        socket.serializeAttachment(null);
        socket.close(1008, 'Labs admission ended');
        if (connection) {
          this.broadcast({
            type: 'presence.leave',
            participant: connection.participant,
          });
        }
        return;
      }
      const frameTimes = connection.frameTimes.filter(
        (time) => time > now - 1_000
      );
      if (frameTimes.length >= MAX_FRAMES_PER_SECOND) {
        socket.close(1008, 'Labs frame rate exceeded');
        return;
      }
      frameTimes.push(now);
      socket.serializeAttachment({ ...connection, frameTimes });

      const parsed = readLabsFrame(raw);
      if (parsed.kind !== 'message') {
        socket.close(
          parsed.kind === 'too-large' ? 1009 : 1008,
          'Invalid Labs frame'
        );
        return;
      }

      const { frame } = parsed;
      const { participant } = connection;
      if (frame.type === 'sync.hello' || frame.type === 'sync.update') {
        await this.queueSync(socket, connection, frame);
      } else {
        this.broadcast({ ...frame, participant });
      }
    }

    private async queueSync(
      socket: Socket,
      connection: Connection,
      frame: Extract<LabsClientFrame, { type: 'sync.hello' | 'sync.update' }>
    ) {
      if (
        this.pendingSyncs.has(socket) ||
        this.pendingSyncs.size >= MAX_PENDING_SYNCS
      ) {
        socket.close(1013, 'Labs sync queue is full');
        return;
      }
      this.pendingSyncs.add(socket);
      const job = this.syncTail
        .then(async () => {
          if (!this.isActive(socket, connection)) return;
          try {
            const scope = {
              serverId: connection.serverId,
              actorId: connection.participant.actorId,
            };
            const persistence = this.env.WORLDS_LABS_PERSISTENCE;
            if (frame.type === 'sync.hello') {
              const { opSeq, state } = await persistence.loadSnapshot(scope);
              if ((state?.length ?? 0) > MAX_LABS_SNAPSHOT_BASE64) {
                socket.close(1009, 'Labs snapshot exceeds the limit');
                return;
              }
              if (this.isActive(socket, connection))
                send(
                  socket,
                  JSON.stringify({ type: 'sync.snapshot', opSeq, state })
                );
              return;
            }
            const { bytes, update } = frame;
            const { opSeq } = await persistence.appendUpdate({
              ...scope,
              update: bytes,
            });
            this.broadcast({ type: 'sync.update', opSeq, update });
          } catch {
            if (this.isActive(socket, connection))
              socket.close(1011, 'Labs persistence failed');
          }
        })
        .finally(() => this.pendingSyncs.delete(socket));
      this.syncTail = job.catch(() => undefined);
      await job;
    }

    async webSocketClose(socket: Socket, code: number, reason: string) {
      await this.initialized;
      const connection = attachment(socket);
      socket.serializeAttachment(null);
      socket.close(code === 1005 || code === 1006 ? 1000 : code, reason);
      if (connection)
        this.broadcast({
          type: 'presence.leave',
          participant: connection.participant,
        });
    }

    async webSocketError(socket: Socket) {
      await this.webSocketClose(socket, 1011, 'Labs socket failed');
    }
  };
}

export const LabsRoom = createLabsRoom();
