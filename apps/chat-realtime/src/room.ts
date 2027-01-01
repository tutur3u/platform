import type { ChatRealtimeEvent } from '@tuturuuu/realtime/chat';
import { DurableObject } from 'cloudflare:workers';
import type { ChatRealtimeSubscribeTicket } from '@tuturuuu/realtime/chat/ticket';
import {
  canReceive,
  CLOSE,
  type ClientFrame,
  consumeRate,
  isExpired,
  isStopped,
  json,
  LIMITS,
  parseClientFrame,
  parseSince,
  ROOM_TICKET_HEADER,
  type ServerFrame,
  type SocketAttachment,
  SUBPROTOCOL,
} from './protocol';
import { FrameLog } from './frame-log';
import { RoomAdmission } from './room-admission';

function safeClose(ws: WebSocket, code: number, reason: string) {
  try {
    ws.close(code, reason);
  } catch {
    // The socket is already closing.
  }
}

/**
 * Shared hibernating WebSocket room. Work happens inside a request, a socket
 * event or one expiry alarm; there are no outbound fetches or timers.
 *
 * The expiry alarm is the only scheduled wake. It fires at the earliest open
 * socket's ticket expiry, closes expired sockets (or every socket while the
 * stop fence is set) and reschedules only while open sockets remain, so an
 * empty or stopped room schedules nothing further. Idle receive-only sockets
 * therefore close within one ticket lifetime even if they never send a frame.
 */
export abstract class ChatRoom extends DurableObject<Env> {
  protected abstract readonly maxSockets: number;
  protected abstract readonly roomKind: 'inbox' | 'conversation';
  protected readonly log: FrameLog;
  protected readonly admission: RoomAdmission;
  private readonly attachments = new WeakMap<WebSocket, SocketAttachment>();
  private presenceWindow = { count: 0, windowStart: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.log = new FrameLog(ctx.storage);
    this.admission = new RoomAdmission(ctx.storage);
  }

  async fetch(request: Request) {
    if (isStopped(this.env)) {
      this.closeAll(CLOSE.stopped, 'stopped');
      return json({ error: 'stopped' }, 503);
    }
    const url = new URL(request.url);
    if (url.pathname === '/publish' && request.method === 'POST') {
      return this.publish(await request.json<ChatRealtimeEvent>());
    }
    if (url.pathname === '/connect') {
      const ticket = JSON.parse(
        request.headers.get(ROOM_TICKET_HEADER) ?? 'null'
      ) as ChatRealtimeSubscribeTicket | null;
      if (!ticket || ticket.room !== this.roomKind)
        return json({ error: 'Unauthorized' }, 401);
      return await this.acceptTicket(ticket, url);
    }
    return json({ error: 'Not found' }, 404);
  }

  protected abstract publish(
    event: ChatRealtimeEvent
  ): Promise<Response> | Response;
  protected abstract onReady(
    ws: WebSocket,
    ticket: ChatRealtimeSubscribeTicket,
    url: URL
  ): void;
  protected onClientFrame(
    _ws: WebSocket,
    _attachment: SocketAttachment,
    _frame: ClientFrame
  ) {}
  protected onLeave(
    _userId: string,
    _stillConnected: boolean,
    _left: WebSocket
  ) {}

  private async acceptTicket(ticket: ChatRealtimeSubscribeTicket, url: URL) {
    const now = Date.now();
    if (isExpired(ticket, now) || !this.admission.mayConnect(ticket, now)) {
      return json({ error: 'Unauthorized' }, 401);
    }
    if (
      !this.admission.consumeConnect(ticket.userId, now, this.maxSockets * 2)
    ) {
      return json({ error: 'Too many connections' }, 429);
    }
    this.evictExpired(now);
    if (this.ctx.getWebSockets().length >= this.maxSockets) {
      return json({ error: 'Room full' }, 503);
    }
    const own = this.ctx
      .getWebSockets(ticket.userId)
      .filter((ws) => ws.readyState === WebSocket.OPEN);
    for (
      let excess = own.length - LIMITS.socketsPerUserPerRoom + 1;
      excess > 0;
      excess -= 1
    ) {
      const oldest = own.shift();
      if (oldest) safeClose(oldest, CLOSE.policy, 'replaced');
    }

    // Schedule before accepting: if storage fails, no socket is left without
    // an expiry wake. An alarm that finds no sockets schedules nothing.
    await this.scheduleExpiry(ticket.exp * 1000);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, [ticket.userId]);
    this.saveAttachment(server, {
      count: 0,
      exp: ticket.exp,
      iat: ticket.iat,
      // Not in the foreground until the client says so.
      state: 'background',
      userId: ticket.userId,
      windowStart: now,
    } satisfies SocketAttachment);
    this.onReady(server, ticket, url);
    return new Response(null, {
      headers: { 'Sec-WebSocket-Protocol': SUBPROTOCOL },
      status: 101,
      webSocket: client,
    });
  }

  async alarm() {
    if (isStopped(this.env)) {
      // Terminal: a stopped room closes everything and schedules nothing.
      this.closeAll(CLOSE.stopped, 'stopped');
      return;
    }
    const now = Date.now();
    this.evictExpired(now);
    let next: number | null = null;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) continue;
      const at = attachment.exp * 1000;
      if (next === null || at < next) next = at;
    }
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  /** Moves the single expiry alarm earlier; never adds a second wake. */
  private async scheduleExpiry(atMs: number) {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > atMs) {
      await this.ctx.storage.setAlarm(atMs);
    }
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (isStopped(this.env)) {
      this.closeAll(CLOSE.stopped, 'stopped');
      return;
    }
    const attachment = this.getAttachment(ws);
    const now = Date.now();
    if (!attachment) return safeClose(ws, CLOSE.policy, 'unknown socket');
    if (isExpired(attachment, now)) return this.expire(ws);
    const frame = parseClientFrame(data);
    if (frame === 'too-big') return safeClose(ws, CLOSE.tooBig, 'too big');
    const allowed = consumeRate(attachment, now);
    this.saveAttachment(ws, attachment);
    if (!allowed) return safeClose(ws, CLOSE.policy, 'rate limited');
    if (frame) this.onClientFrame(ws, attachment, frame);
  }

  async webSocketClose(ws: WebSocket, code: number) {
    safeClose(ws, code === 1005 || code === 1006 ? 1000 : code, 'closed');
    this.leave(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.leave(ws);
  }

  private leave(ws: WebSocket) {
    const attachment = this.getAttachment(ws);
    if (!attachment) return;
    const stillConnected = this.ctx
      .getWebSockets(attachment.userId)
      .some((other) => other !== ws && other.readyState === WebSocket.OPEN);
    this.onLeave(attachment.userId, stillConnected, ws);
  }

  private getAttachment(ws: WebSocket) {
    const cached = this.attachments.get(ws);
    if (cached) return cached;
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment) this.attachments.set(ws, attachment);
    return attachment;
  }

  protected stateOf(ws: WebSocket) {
    return this.getAttachment(ws)?.state;
  }

  protected saveAttachment(ws: WebSocket, attachment: SocketAttachment) {
    this.attachments.set(ws, attachment);
    ws.serializeAttachment(attachment);
  }

  protected broadcastPresence(
    frame: Extract<ServerFrame, { t: 'online' | 'presence' | 'typing' }>,
    admit?: (attachment: SocketAttachment, ws: WebSocket) => boolean
  ) {
    if (
      consumeRate(
        this.presenceWindow,
        Date.now(),
        LIMITS.presenceBroadcastsPerWindow
      )
    ) {
      this.broadcast(frame, admit);
    }
  }

  protected replay(ws: WebSocket, userId: string, url: URL) {
    const since = parseSince(url.searchParams.get('since'));
    if (since === null) return;
    const replay = this.log.since(since);
    if (replay.kind === 'resync') this.send(ws, { t: 'resync' });
    if (replay.kind !== 'replay') return;
    for (const frame of replay.frames) {
      if (canReceive(frame.event, userId)) {
        this.send(ws, { event: frame.event, seq: frame.seq, t: 'event' });
      }
    }
  }

  protected send(ws: WebSocket, frame: ServerFrame) {
    try {
      ws.send(JSON.stringify(frame));
    } catch {
      // Closed sockets are dropped by the runtime.
    }
  }

  private expire(ws: WebSocket) {
    this.send(ws, { t: 'expired' });
    safeClose(ws, CLOSE.expired, 'ticket expired');
  }

  private evictExpired(now: number) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) this.expire(ws);
    }
  }

  /** Sends to every live socket the filter admits; expired sockets close. */
  protected broadcast(
    frame: ServerFrame,
    admit: (attachment: SocketAttachment, ws: WebSocket) => boolean = () => true
  ) {
    const now = Date.now();
    const payload = JSON.stringify(frame);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) {
        this.expire(ws);
        continue;
      }
      if (!admit(attachment, ws)) continue;
      try {
        ws.send(payload);
      } catch {
        // Closed sockets are dropped by the runtime.
      }
    }
  }

  /**
   * Distinct live users; any foreground socket makes its user foreground.
   * `except` leaves out a socket that is only just joining or leaving.
   */
  protected liveUsers(except?: WebSocket) {
    const now = Date.now();
    const users = new Map<string, SocketAttachment['state']>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) continue;
      if (users.get(attachment.userId) !== 'foreground') {
        users.set(attachment.userId, attachment.state);
      }
    }
    return users;
  }

  protected closeUser(userId: string, issuedThrough: number) {
    for (const ws of this.ctx.getWebSockets(userId)) {
      const issuedAt = this.getAttachment(ws)?.iat ?? 0;
      if (issuedAt <= issuedThrough) safeClose(ws, CLOSE.removed, 'removed');
    }
  }

  protected closeAll(code: number, reason: string) {
    for (const ws of this.ctx.getWebSockets()) {
      if (code === CLOSE.stopped) this.send(ws, { t: 'stopped' });
      safeClose(ws, code, reason);
    }
  }
}
