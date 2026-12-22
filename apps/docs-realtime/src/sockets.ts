import { channelClientFrameSchema } from '@tuturuuu/realtime/channels';
import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  awarenessRemoval,
  collaborationColor,
  DOCS_AWARENESS_BYTES,
  DOCS_TICKET_SECONDS,
  DOCS_UPDATE_BYTES,
  type DocsScope,
  type DocsTicket,
  docsRoomKey,
  docsTicketSchema,
  normalizeAwarenessUpdate,
} from '@tuturuuu/realtime/documents/server';

/**
 * Frames one socket may send per minute. Someone typing without a pause sends
 * about 460: up to 400 presence frames, one update a second and a renewal.
 */
const MAX_SOCKET_MESSAGES = 600;
const SOCKET_BUDGET_MS = 60_000;
export const MAX_SOCKETS = 8;

type SocketState = {
  actor: string;
  expiresAt: number;
  windowAt: number;
  messages: number;
  totalAt: number;
  total: number;
  presenceAt: number;
  awareness?: { id: number; clock: number; bytes: string };
};

function frame(event: string, payload: unknown) {
  return JSON.stringify({ type: 'broadcast', event, payload });
}

function bytes(value: unknown, max: number) {
  return Array.isArray(value) &&
    value.length <= max &&
    value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    ? Uint8Array.from(value)
    : null;
}

export class DocsSockets {
  constructor(
    private state: DurableObjectState,
    private active: () => unknown
  ) {}

  get count() {
    return this.state.getWebSockets().length;
  }

  private attachment(socket: WebSocket) {
    return socket.deserializeAttachment() as SocketState;
  }

  private peers(exclude?: WebSocket) {
    const now = Date.now();
    return this.state
      .getWebSockets()
      .filter(
        (socket) =>
          socket !== exclude &&
          socket.readyState === WebSocket.OPEN &&
          this.attachment(socket).expiresAt > now
      );
  }

  deadline() {
    return Math.min(
      ...this.peers().map((socket) => this.attachment(socket).expiresAt)
    );
  }

  open(ticket: DocsTicket, snapshot: unknown) {
    const [client, server] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(server);
    server.serializeAttachment({
      actor: ticket.actor,
      expiresAt: ticket.exp * 1000,
      windowAt: Date.now(),
      messages: 0,
      totalAt: Date.now(),
      total: 0,
      presenceAt: 0,
    } satisfies SocketState);
    this.send(server, 'docs-snapshot', snapshot);
    for (const peer of this.peers(server)) {
      const presence = this.attachment(peer).awareness;
      if (presence)
        this.send(server, 'awareness', [
          ...Buffer.from(presence.bytes, 'base64'),
        ]);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  receive(
    socket: WebSocket,
    message: string | ArrayBuffer,
    scope: DocsScope,
    secret: string | undefined
  ) {
    const info = this.attachment(socket);
    const now = Date.now();
    if (!this.active() || now >= info.expiresAt) throw new Error('Room closed');
    if (now - info.windowAt >= 1000) {
      info.windowAt = now;
      info.messages = 0;
    }
    if (now - info.totalAt >= SOCKET_BUDGET_MS) {
      info.totalAt = now;
      info.total = 0;
    }
    if (
      ++info.messages > 16 ||
      ++info.total > MAX_SOCKET_MESSAGES ||
      typeof message !== 'string' ||
      message.length > DOCS_UPDATE_BYTES * 4 + 256
    )
      throw new Error('Frame limit');
    socket.serializeAttachment(info);
    const data = channelClientFrameSchema.parse(JSON.parse(message));
    if (data.type === 'authenticate') {
      const ticket = docsTicketSchema.parse(
        verifyRealtimePayload(data.token, secret)
      );
      if (
        docsRoomKey(ticket) !== docsRoomKey(scope) ||
        ticket.actor !== info.actor ||
        ticket.exp * 1000 <= now ||
        ticket.exp * 1000 > now + DOCS_TICKET_SECONDS * 1000
      )
        throw new Error('Invalid renewal');
      info.expiresAt = ticket.exp * 1000;
      socket.serializeAttachment(info);
      return { kind: 'renewed' } as const;
    }
    if (data.type === 'broadcast' && data.event === 'awareness') {
      if (now - info.presenceAt < 150) return;
      const update = bytes(data.payload, DOCS_AWARENESS_BYTES);
      if (!update) throw new Error('Invalid awareness');
      const normalized = normalizeAwarenessUpdate(
        update,
        info.actor,
        info.awareness?.id,
        true,
        {
          name: info.actor.slice(0, 6),
          color: collaborationColor(info.actor),
        }
      );
      if (
        !normalized ||
        (info.awareness && normalized.clock < info.awareness.clock) ||
        this.peers(socket).some(
          (peer) => this.attachment(peer).awareness?.id === normalized.clientId
        )
      )
        return;
      info.presenceAt = now;
      info.awareness = {
        id: normalized.clientId,
        clock: normalized.clock,
        bytes: Buffer.from(normalized.update).toString('base64'),
      };
      socket.serializeAttachment(info);
      this.broadcast('awareness', Array.from(normalized.update), socket);
      return;
    }
    if (data.type !== 'broadcast' || data.event !== 'docs-update') return;
    const payload = data.payload as { id?: number; update?: unknown } | null;
    const update = bytes(payload?.update, DOCS_UPDATE_BYTES);
    if (
      !update?.length ||
      typeof payload?.id !== 'number' ||
      !Number.isSafeInteger(payload.id) ||
      payload.id < 1
    )
      throw new Error('Invalid update');
    return { kind: 'update', update, id: payload.id } as const;
  }

  send(socket: WebSocket, event: string, payload: unknown) {
    if (
      socket.readyState === WebSocket.OPEN &&
      this.attachment(socket).expiresAt > Date.now()
    )
      socket.send(frame(event, payload));
  }

  broadcast(event: string, payload: unknown, exclude?: WebSocket) {
    const message = frame(event, payload);
    for (const socket of this.peers(exclude)) socket.send(message);
  }

  close(socket: WebSocket, reason: string, code = 1008) {
    if (socket.readyState === WebSocket.OPEN) socket.close(code, reason);
    this.removePresence(socket);
  }

  removePresence(socket: WebSocket) {
    const info = this.attachment(socket);
    if (this.active() && info.awareness) {
      const { id, clock } = info.awareness;
      info.awareness = undefined;
      socket.serializeAttachment(info);
      this.broadcast(
        'awareness',
        Array.from(awarenessRemoval(id, clock)),
        socket
      );
    }
  }

  closeAll(reason: string, code?: number) {
    for (const socket of this.state.getWebSockets())
      this.close(socket, reason, code);
  }

  expire() {
    const now = Date.now();
    for (const socket of this.state.getWebSockets()) {
      if (!this.active() || this.attachment(socket).expiresAt <= now)
        this.close(socket, 'Room or ticket expired');
    }
  }
}
