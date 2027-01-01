import type { ChatRealtimeEvent } from '@tuturuuu/realtime/chat';
import { DurableObject } from 'cloudflare:workers';
import type { ChatRealtimeSubscribeTicket } from '@tuturuuu/realtime/chat/ticket';
import {
  canReceive,
  changesPerEvent,
  CLOSE,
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
import { FrontLog } from './front-log';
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
 * event or one alarm; there are no outbound fetches or timers.
 *
 * The alarm is the only scheduled wake. It fires at the earliest of the open
 * sockets' ticket expiries, the moment someone stops being in front, and the
 * time to go on with changes that had to wait. It closes expired sockets (or
 * every socket while the stop fence is set). Idle receive-only sockets
 * therefore close within one ticket lifetime even if they never send a frame.
 * An empty room wakes only until it has deleted who was in front; a stopped
 * room deletes that at its next alarm and schedules nothing further.
 */
export abstract class ChatRoom extends DurableObject<Env> {
  protected abstract readonly maxSockets: number;
  protected abstract readonly roomKind: 'inbox' | 'conversation';
  protected readonly log: FrameLog;
  protected readonly admission: RoomAdmission;
  protected readonly front: FrontLog;
  /** How long one report of the foreground counts. */
  protected readonly frontMs: number = LIMITS.frontMs;
  /** How many presence messages one event may send. */
  protected readonly presenceSends: number = LIMITS.presenceSendsPerEvent;
  private readonly attachments = new WeakMap<WebSocket, SocketAttachment>();
  private presenceWindow = { count: 0, windowStart: 0 };
  private readonly typingWindow = { count: 0, windowStart: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.log = new FrameLog(ctx.storage);
    this.admission = new RoomAdmission(ctx.storage);
    this.front = new FrontLog(ctx.storage);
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
  /** Until when this person is in front now; null leaves it as it is. */
  protected abstract frontUntil(
    userId: string,
    seenInFront: boolean,
    now: number,
    except?: WebSocket
  ): number | null;
  /** What the others hear when a person comes to or leaves the front. */
  protected abstract frontFrame(
    userId: string,
    front: boolean,
    except?: WebSocket
  ): Extract<ServerFrame, { t: 'online' | 'presence' }>;
  protected onTyping(_userId: string, _on: boolean) {}
  protected onLeave(_userId: string, _stillConnected: boolean) {}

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
    if (!this.hasOpenSocket()) this.front.forgetEnded(now);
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
    // an expiry wake.
    await this.scheduleWake(ticket.exp * 1000);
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
    await this.tellFront();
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
      this.front.forgetAll();
      return;
    }
    const now = Date.now();
    this.evictExpired(now);
    let next = this.nextLook(this.announceFront());
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) continue;
      const at = attachment.exp * 1000;
      if (next === null || at < next) next = at;
    }
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  /** Moves the single alarm earlier; never adds a second wake. */
  private async scheduleWake(atMs: number) {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > atMs) {
      await this.ctx.storage.setAlarm(atMs);
    }
  }

  private hasOpenSocket() {
    return this.ctx
      .getWebSockets()
      .some((ws) => ws.readyState === WebSocket.OPEN);
  }

  /** In front: they said so, and not longer than `frontMs` ago. */
  private isFront(attachment: SocketAttachment, now: number) {
    return (
      attachment.state === 'foreground' &&
      now - (attachment.seen ?? 0) < this.frontMs
    );
  }

  /** The last report from this person's open pages in front, or 0. */
  protected lastSeenInFront(userId: string, now: number, except?: WebSocket) {
    let last = 0;
    for (const ws of this.ctx.getWebSockets(userId)) {
      if (ws === except || ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) continue;
      if (this.isFront(attachment, now))
        last = Math.max(last, attachment.seen ?? 0);
    }
    return last;
  }

  /** True while this person has an open connection. */
  protected isHere(userId: string, except?: WebSocket) {
    const now = Date.now();
    return this.ctx.getWebSockets(userId).some((ws) => {
      if (ws === except || ws.readyState !== WebSocket.OPEN) return false;
      const attachment = this.getAttachment(ws);
      return attachment !== null && !isExpired(attachment, now);
    });
  }

  protected isTold(userId: string) {
    return this.front.isTold(userId);
  }

  private async updateFront(
    userId: string,
    seenInFront: boolean,
    now: number,
    except?: WebSocket
  ) {
    const until = this.frontUntil(userId, seenInFront, now, except);
    if (until === null) return;
    if (this.front.set(userId, until, now, this.frontMs / 30))
      await this.tellFront(except);
  }

  private async tellFront(except?: WebSocket) {
    const next = this.nextLook(this.announceFront(except));
    if (next !== null) await this.scheduleWake(next);
  }

  /**
   * An empty room has nobody to tell. It deletes whose time is over and looks
   * again when that is true of everybody, so nobody's time stays stored.
   */
  private nextLook(next: number | null) {
    if (this.hasOpenSocket()) return next;
    const now = Date.now();
    this.front.forgetEnded(now);
    return this.front.lastEnd(now);
  }

  /**
   * Tells the others who came to or left the front, within the budget and
   * within what one event may send. Returns when to look again: the next end,
   * or sooner if some had to wait.
   */
  private announceFront(except?: WebSocket) {
    const now = Date.now();
    let next = this.front.nextEnd(now);
    const pending = this.front.pending(
      now,
      LIMITS.presenceBroadcastsPerWindow + 1
    );
    let left = changesPerEvent(
      this.ctx.getWebSockets().length,
      this.presenceSends
    );
    for (const { front, userId } of pending) {
      if (left === 0) {
        const resumeAt = now + LIMITS.presencePauseMs;
        next = Math.min(next ?? resumeAt, resumeAt);
        break;
      }
      left -= 1;
      if (!this.broadcastPresence(this.frontFrame(userId, front, except))) {
        const retryAt = this.presenceWindow.windowStart + LIMITS.windowMs;
        next = Math.min(next ?? retryAt, retryAt);
        break;
      }
      this.front.markTold(userId, front);
    }
    return next;
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (isStopped(this.env)) {
      this.closeAll(CLOSE.stopped, 'stopped');
      return;
    }
    // Nothing counts any more once the room has closed the connection.
    if (ws.readyState !== WebSocket.OPEN) return;
    const attachment = this.getAttachment(ws);
    const now = Date.now();
    if (!attachment) return safeClose(ws, CLOSE.policy, 'unknown socket');
    if (isExpired(attachment, now)) return this.expire(ws);
    const frame = parseClientFrame(data);
    if (frame === 'too-big') return safeClose(ws, CLOSE.tooBig, 'too big');
    const allowed = consumeRate(attachment, now);
    const wasFront = this.isFront(attachment, now);
    if (allowed && frame?.t === 'presence') {
      attachment.state = frame.state;
      if (frame.state === 'foreground') attachment.seen = now;
    }
    this.saveAttachment(ws, attachment);
    if (!allowed) return safeClose(ws, CLOSE.policy, 'rate limited');
    if (frame?.t === 'typing') this.onTyping(attachment.userId, frame.on);
    if (frame?.t === 'presence')
      await this.updateFront(
        attachment.userId,
        wasFront || frame.state === 'foreground',
        now
      );
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    _reason: string,
    wasClean: boolean
  ) {
    safeClose(ws, code === 1005 || code === 1006 ? 1000 : code, 'closed');
    await this.leave(ws, wasClean);
  }

  async webSocketError(ws: WebSocket) {
    await this.leave(ws, false);
  }

  /** `heard`: the client itself took part, so it was there until now. */
  private async leave(ws: WebSocket, heard: boolean) {
    const attachment = this.getAttachment(ws);
    // A stopped room tells nobody and schedules nothing.
    if (!attachment || isStopped(this.env)) return;
    const now = Date.now();
    const { userId } = attachment;
    const stillConnected = this.ctx
      .getWebSockets(userId)
      .some((other) => other !== ws && other.readyState === WebSocket.OPEN);
    this.onLeave(userId, stillConnected);
    const wasFront = this.isFront(attachment, now);
    // Without a word from the client, its last report keeps counting.
    if (wasFront) await this.updateFront(userId, heard, now, ws);
  }

  private getAttachment(ws: WebSocket) {
    const cached = this.attachments.get(ws);
    if (cached) return cached;
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment) this.attachments.set(ws, attachment);
    return attachment;
  }

  protected saveAttachment(ws: WebSocket, attachment: SocketAttachment) {
    this.attachments.set(ws, attachment);
    ws.serializeAttachment(attachment);
  }

  /** False when the room's budget for this window is used up. */
  protected broadcastPresence(
    frame: Extract<ServerFrame, { t: 'online' | 'presence' }>
  ) {
    const allowed = consumeRate(
      this.presenceWindow,
      Date.now(),
      LIMITS.presenceBroadcastsPerWindow
    );
    if (allowed) this.broadcastToOthers(frame);
    return allowed;
  }

  /** Typing has a budget of its own, so it cannot hold presence back. */
  protected broadcastTyping(frame: Extract<ServerFrame, { t: 'typing' }>) {
    if (
      consumeRate(
        this.typingWindow,
        Date.now(),
        LIMITS.typingBroadcastsPerWindow
      )
    )
      this.broadcastToOthers(frame);
  }

  private broadcastToOthers(
    frame: Extract<ServerFrame, { t: 'online' | 'presence' | 'typing' }>
  ) {
    this.broadcast(frame, (other) => other.userId !== frame.userId);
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
   */
  protected liveUsers() {
    const now = Date.now();
    const users = new Map<string, SocketAttachment['state']>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const attachment = this.getAttachment(ws);
      if (!attachment || isExpired(attachment, now)) continue;
      if (users.get(attachment.userId) !== 'foreground') {
        users.set(
          attachment.userId,
          this.isFront(attachment, now) ? 'foreground' : 'background'
        );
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
