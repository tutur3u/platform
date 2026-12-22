import { Y } from '@tuturuuu/realtime/collaboration/server';
import {
  channelBroadcastSchema as broadcast,
  CHANNEL_FRAME_BYTES,
  type ChannelTicket,
  channelTicketSchema,
  channelClientFrameSchema as frame,
} from '../../../packages/realtime/src/channels/schema';
import { channelTicketOwner } from '../../../packages/realtime/src/core/opaque-ids';
import { serviceRequestHeaders } from '../../../packages/realtime/src/core/service-request';
import {
  signRealtimePayload,
  verifyRealtimePayload,
} from '../../../packages/realtime/src/core/token';
import {
  allowedCursorUser,
  awarenessRemoval,
  normalizeAwarenessUpdate,
} from '../../../packages/realtime/src/documents/awareness';
import {
  DOCUMENT_CHECKPOINT_EVENT,
  DOCUMENT_STATE_BYTES,
  type DocumentCheckpointStatus,
} from '../../../packages/realtime/src/documents/checkpoint';

const MEETING_DOCUMENT_TAB = /^meeting-document-[a-f0-9-]{36}-[a-f0-9-]{36}$/;
/**
 * Saves attempted once no editor is left to keep the room awake: when the
 * host ends the meeting, the last person leaves, or every ticket expires.
 * Each attempt is reserved durably before the request, so restarts and
 * failed writes cannot add attempts.
 */
export const FINAL_SAVE_ATTEMPTS = 5;
/** Wait after final attempt n (1-based) before attempt n + 1. */
export const FINAL_SAVE_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000];
/** No final attempt starts later than this after the first one. */
export const FINAL_SAVE_WINDOW_MS = 3_600_000;
/**
 * Minimum time between end saves, which skip the editing-time throttle. The
 * last one is stored with its reservation, so eviction and restarts keep it.
 */
export const END_SAVE_GAP_MS = 2_000;
/**
 * Longest an editor back in the room waits after the last save request, end
 * save or editing-time, so rejoining while saves fail never brings the next
 * one closer than this.
 */
export const EDITOR_RETURN_WAIT_MS = 60_000;
const endSaveReadyAt = (metadata: { endSaveAt?: number }) =>
  (metadata.endSaveAt ?? -Infinity) + END_SAVE_GAP_MS;
const editorReturnAt = (metadata: {
  endSaveAt?: number;
  editSaveAt?: number;
}) =>
  Math.max(metadata.endSaveAt ?? 0, metadata.editSaveAt ?? 0) +
  EDITOR_RETURN_WAIT_MS;
/** Whether a checkpoint answer reports a stored revision ahead of `version`. */
const staleAnswer = (answer: string, version: number) => {
  try {
    const { revision } = JSON.parse(answer) as { revision?: unknown };
    return Number(revision) > version;
  } catch {
    return false;
  }
};
const finalSaveStopped = (metadata: {
  checkpointRetry?: { attempts: number; expiresAt: number };
}) =>
  (metadata.checkpointRetry?.attempts ?? 0) >= FINAL_SAVE_ATTEMPTS ||
  (metadata.checkpointRetry?.expiresAt ?? Infinity) <= Date.now();
export interface ChannelRoomEnv {
  CHANNEL_ROOM: DurableObjectNamespace;
  MEET_REALTIME_TOKEN_SECRET: string;
  PLATFORM_API_BASE_URL?: string;
}
type Attachment = {
  ticket: ChannelTicket;
  id: string;
  self: boolean;
  presence: Record<string, unknown> | null;
  windowAt: number;
  count: number;
  awarenessClientId?: number;
  awarenessClock?: number;
};
/** Broadcast/presence authority and durable rich-text document transport. */
export class ChannelRoomDurableObject implements DurableObject {
  private doc = new Y.Doc();
  private dirty = false;
  private metadata: {
    topic: string;
    ownerId: string;
    documentId: string;
    savedHash?: string;
    checkpointAt: number;
    version: number;
    checkpointFailures?: number;
    checkpointRetry?: { attempts: number; expiresAt: number };
    checkpointStatus?: DocumentCheckpointStatus;
    endSaveAt?: number;
    /** When the last editing-time save request started. */
    editSaveAt?: number;
  } | null = null;
  private ready: Promise<void>;
  private alarmInFlight: Promise<void> | null = null;
  private alarmUpdate: Promise<void> = Promise.resolve();
  constructor(
    private state: DurableObjectState,
    private env: ChannelRoomEnv
  ) {
    this.ready = state.blockConcurrencyWhile(async () => {
      const update = await state.storage.get<Uint8Array>('document');
      if (update) Y.applyUpdate(this.doc, update);
      this.metadata = (await state.storage.get('metadata')) ?? null;
    });
  }
  async fetch(request: Request) {
    await this.ready;
    const ticket = JSON.parse(
      request.headers.get('x-channel-ticket') ?? 'null'
    ) as ChannelTicket | null;
    if (!ticket || ticket.exp * 1000 <= Date.now())
      return new Response(null, { status: 401 });
    if (ticket.topic.startsWith('meeting-document-')) {
      // Browser tickets seal the owner; only this room reads it.
      const ownerId = channelTicketOwner(
        this.env.MEET_REALTIME_TOKEN_SECRET,
        ticket
      );
      if (!ticket.documentId || !ownerId)
        return new Response(null, { status: 403 });
      if (
        this.metadata &&
        (this.metadata.topic !== ticket.topic ||
          this.metadata.documentId !== ticket.documentId ||
          this.metadata.ownerId !== ownerId)
      )
        return new Response(null, { status: 403 });
      if (!this.metadata) {
        this.metadata = {
          topic: ticket.topic,
          ownerId,
          documentId: ticket.documentId,
          checkpointAt: 0,
          version: ticket.version ?? 0,
        };
        await this.state.storage.put('metadata', this.metadata);
      }
    }
    if (ticket.kind === 'document') {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      return Response.json({
        state: Array.from(Y.encodeStateAsUpdate(this.doc)),
        ...(this.metadata?.checkpointStatus
          ? {
              checkpoint: {
                status: this.metadata.checkpointStatus,
                version: this.metadata.version,
              },
            }
          : {}),
      });
    }
    if (ticket.kind === 'publish') {
      if (request.method !== 'POST') return new Response(null, { status: 405 });
      const text = await request.text();
      if (new TextEncoder().encode(text).length > CHANNEL_FRAME_BYTES)
        return new Response(null, { status: 413 });
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return new Response(null, { status: 400 });
      }
      const parsed = broadcast.safeParse(value);
      if (!parsed.success) return new Response(null, { status: 400 });
      this.broadcast(parsed.data);
      return Response.json({ ok: true });
    }
    if (request.headers.get('Upgrade') !== 'websocket')
      return new Response(null, { status: 426 });
    if (this.state.getWebSockets().length >= 128)
      return new Response(null, { status: 429 });
    // An editor back during or after a failing final save saves on the editing
    // schedule, at most a minute after the last save request of any kind, so
    // repeated joins cannot bring saves closer together. Its attempt budget is
    // kept: only a successful save resets it. The new time is stored before
    // the socket is accepted, so an eviction before the alarm keeps it and a
    // failed write changes nothing. The alarm runs even when the save is
    // already due, since a spent budget leaves no alarm pending. After a
    // conflict the joining editor gets the retry the room already scheduled,
    // never an earlier one.
    const metadata = this.metadata;
    if (metadata?.checkpointRetry && ticket.role === 'editor') {
      if (metadata.checkpointStatus !== 'conflict') {
        const returning = {
          ...metadata,
          checkpointAt: Math.min(
            metadata.checkpointAt,
            editorReturnAt(metadata)
          ),
        };
        await this.state.storage.put('metadata', returning);
        Object.assign(metadata, returning);
      }
      this.state.waitUntil(this.schedulePersistence());
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const socket = pair[1];
    const attachment: Attachment = {
      ticket,
      id: crypto.randomUUID(),
      self: new URL(request.url).searchParams.get('self') === 'true',
      presence: null,
      windowAt: Date.now(),
      count: 0,
    };
    socket.serializeAttachment(attachment);
    this.state.acceptWebSocket(socket);
    this.send(socket, { type: 'presence', state: this.presenceState() });
    if (
      ticket.topic.startsWith('task-editor-') ||
      ticket.topic.startsWith('meeting-document-')
    )
      this.send(socket, {
        type: 'broadcast',
        event: 'message',
        payload: Array.from(Y.encodeStateAsUpdate(this.doc)),
      });
    if (this.metadata?.checkpointStatus)
      this.send(socket, {
        type: 'broadcast',
        event: DOCUMENT_CHECKPOINT_EVENT,
        payload: {
          status: this.metadata.checkpointStatus,
          version: this.metadata.version,
        },
      });
    // An alarm also expires quiet sockets; expired tickets cannot retain read access.
    await this.scheduleExpiry(ticket.exp * 1000);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    const attachment = socket.deserializeAttachment() as Attachment;
    if (attachment.ticket.exp * 1000 <= Date.now())
      return socket.close(1008, 'Ticket expired');
    if (
      typeof message !== 'string' ||
      new TextEncoder().encode(message).length > CHANNEL_FRAME_BYTES
    )
      return socket.close(1009, 'Frame exceeds limit');
    if (Date.now() - attachment.windowAt >= 1000) {
      attachment.windowAt = Date.now();
      attachment.count = 0;
    }
    if (++attachment.count > 30) return socket.close(1008, 'Rate limit');
    try {
      const parsed = frame.parse(JSON.parse(message));
      if (parsed.type === 'authenticate') {
        const next = channelTicketSchema.safeParse(
          verifyRealtimePayload(
            parsed.token,
            this.env.MEET_REALTIME_TOKEN_SECRET
          )
        );
        if (
          !next.success ||
          next.data.kind !== 'join' ||
          next.data.exp * 1000 <= Date.now() ||
          next.data.topic !== attachment.ticket.topic ||
          next.data.userId !== attachment.ticket.userId ||
          channelTicketOwner(this.env.MEET_REALTIME_TOKEN_SECRET, next.data) !==
            channelTicketOwner(
              this.env.MEET_REALTIME_TOKEN_SECRET,
              attachment.ticket
            ) ||
          next.data.documentId !== attachment.ticket.documentId
        )
          return socket.close(1008, 'Invalid refresh');
        attachment.ticket = next.data;
        socket.serializeAttachment(attachment);
        this.state.waitUntil(this.scheduleExpiry(next.data.exp * 1000));
        return;
      }
      if (parsed.type === 'broadcast') {
        if (parsed.event === DOCUMENT_CHECKPOINT_EVENT)
          return socket.close(1008, 'Service-only event');
        if (attachment.ticket.role !== 'editor' && parsed.event !== 'awareness')
          return socket.close(1008, 'Read only');
        if (
          (attachment.ticket.topic.startsWith('task-editor-') ||
            attachment.ticket.topic.startsWith('meeting-document-')) &&
          parsed.event === 'message'
        ) {
          if (
            !Array.isArray(parsed.payload) ||
            parsed.payload.length > DOCUMENT_STATE_BYTES ||
            !parsed.payload.every(
              (value) => Number.isInteger(value) && value >= 0 && value <= 255
            )
          )
            return socket.close(1008, 'Invalid document update');
          const candidate = new Y.Doc();
          try {
            Y.applyUpdate(candidate, Y.encodeStateAsUpdate(this.doc));
            Y.applyUpdate(candidate, Uint8Array.from(parsed.payload));
            const merged = Y.encodeStateAsUpdate(candidate);
            if (merged.length > DOCUMENT_STATE_BYTES)
              return socket.close(1009, 'Document exceeds limit');
            Y.applyUpdate(this.doc, merged);
          } finally {
            candidate.destroy();
          }
          if (this.metadata) this.metadata.version++;
          this.dirty = true;
          this.state.waitUntil(this.schedulePersistence());
        }
        if (parsed.event === 'awareness') {
          if (
            !Array.isArray(parsed.payload) ||
            parsed.payload.length > 16384 ||
            !parsed.payload.every(
              (value) => Number.isInteger(value) && value >= 0 && value <= 255
            )
          )
            return socket.close(1008, 'Invalid awareness');
          const own = normalizeAwarenessUpdate(
            Uint8Array.from(parsed.payload),
            attachment.ticket.userId,
            attachment.awarenessClientId,
            attachment.ticket.topic.startsWith('meeting-document-')
          );
          if (!own) return;
          if (
            attachment.awarenessClientId === undefined &&
            this.state
              .getWebSockets()
              .some(
                (peer) =>
                  peer !== socket &&
                  (peer.deserializeAttachment() as Attachment)
                    .awarenessClientId === own.clientId &&
                  (peer.deserializeAttachment() as Attachment).ticket.userId !==
                    attachment.ticket.userId
              )
          )
            return socket.close(1008, 'Awareness identity collision');
          attachment.awarenessClientId = own.clientId;
          attachment.awarenessClock = own.clock;
          parsed.payload = Array.from(own.update);
        }
        this.broadcast(parsed, attachment.self ? undefined : socket);
      } else {
        if (
          parsed.type === 'track' &&
          new TextEncoder().encode(JSON.stringify(parsed.payload)).length >
            16384
        )
          return socket.close(1009, 'Presence exceeds limit');
        const user = parsed.type === 'track' ? parsed.payload.user : null;
        attachment.presence =
          parsed.type !== 'track'
            ? null
            : attachment.ticket.topic.startsWith('meeting-document-')
              ? // People outside the workspace join meeting documents: relay
                // only the authenticated id and the cursor name and color.
                {
                  user: {
                    ...allowedCursorUser(user),
                    id: attachment.ticket.userId,
                  },
                  user_id: attachment.ticket.userId,
                  userId: attachment.ticket.userId,
                }
              : {
                  ...parsed.payload,
                  ...(user && typeof user === 'object' && !Array.isArray(user)
                    ? {
                        user: {
                          ...user,
                          id: attachment.ticket.userId,
                        },
                      }
                    : Array.isArray(user)
                      ? { user: undefined }
                      : {}),
                  user_id: attachment.ticket.userId,
                  userId: attachment.ticket.userId,
                };
        socket.serializeAttachment(attachment);
        this.broadcast({ type: 'presence', state: this.presenceState() });
      }
      socket.serializeAttachment(attachment);
    } catch {
      socket.close(1008, 'Invalid frame');
    }
  }
  webSocketClose(socket: WebSocket) {
    const attachment = socket.deserializeAttachment() as Attachment;
    socket.close();
    if (
      attachment.awarenessClientId !== undefined &&
      !this.state
        .getWebSockets()
        .some(
          (peer) =>
            peer !== socket &&
            (peer.deserializeAttachment() as Attachment).awarenessClientId ===
              attachment.awarenessClientId &&
            (peer.deserializeAttachment() as Attachment).ticket.exp * 1000 >
              Date.now()
        )
    )
      this.broadcast(
        {
          type: 'broadcast',
          event: 'awareness',
          payload: Array.from(
            awarenessRemoval(
              attachment.awarenessClientId,
              attachment.awarenessClock ?? 0
            )
          ),
        },
        socket
      );
    this.broadcast(
      { type: 'presence', state: this.presenceState(socket) },
      socket
    );
    // The last editor leaving ends the room for its document: save now so the
    // workspace Document shows the final state without waiting out throttling.
    if (
      this.metadata &&
      attachment.ticket.role === 'editor' &&
      !MEETING_DOCUMENT_TAB.test(this.metadata.topic) &&
      !this.hasActiveEditor(socket)
    )
      this.state.waitUntil(this.scheduleAlarm(Date.now()));
  }
  webSocketError(socket: WebSocket) {
    this.webSocketClose(socket);
  }
  /**
   * Moves the alarm earlier, never later, so no pending deadline is lost.
   * Updates run one at a time: two interleaved reads would let the later
   * write replace the earlier deadline.
   */
  private scheduleAlarm(deadline: number) {
    const update = this.alarmUpdate.then(async () => {
      const alarm = await this.state.storage.getAlarm();
      if (!alarm || alarm > deadline)
        await this.state.storage.setAlarm(deadline);
    });
    this.alarmUpdate = update.catch(() => undefined);
    return update;
  }
  private scheduleExpiry(deadline: number) {
    return this.scheduleAlarm(deadline);
  }
  private schedulePersistence() {
    return this.scheduleAlarm(Date.now() + 1000);
  }
  alarm() {
    this.alarmInFlight ??= this.runAlarm().finally(() => {
      this.alarmInFlight = null;
    });
    return this.alarmInFlight;
  }
  private async runAlarm() {
    await this.ready;
    if (this.dirty) {
      this.dirty = false;
      await this.state.storage.put({
        document: Y.encodeStateAsUpdate(this.doc),
        ...(this.metadata ? { metadata: this.metadata } : {}),
      });
    }
    let next = Infinity;
    if (this.metadata) next = await this.checkpointDocument();
    for (const socket of this.state.getWebSockets()) {
      const { ticket } = socket.deserializeAttachment() as Attachment;
      if (ticket.exp * 1000 <= Date.now()) socket.close(1008, 'Ticket expired');
      else next = Math.min(next, ticket.exp * 1000);
    }
    this.broadcast({ type: 'presence', state: this.presenceState() });
    if (this.dirty) next = Math.min(next, Date.now() + 1000);
    // A close or edit during this run may have set an earlier alarm.
    if (Number.isFinite(next)) await this.scheduleAlarm(next);
  }
  private async checkpointDocument() {
    const metadata = this.metadata;
    // Additional meeting tabs live in this room's storage only; the workspace
    // checkpoint accepts the primary meeting document, so calling it for a tab
    // would spend a refused request on every retry.
    if (!metadata || MEETING_DOCUMENT_TAB.test(metadata.topic)) return Infinity;
    // Failures while people were still editing never use up the final save:
    // only attempts made with no editor left count against its budget. Only a
    // successful save resets it; reconnecting does not, so leave and rejoin
    // cycles cannot buy more attempts. A connected editor keeps the editing
    // schedule even after the budget is spent.
    const ending = !this.hasActiveEditor();
    if (ending && finalSaveStopped(metadata)) return Infinity;
    const update = Y.encodeStateAsUpdate(this.doc);
    const version = metadata.version;
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new Uint8Array(update))
      ),
      (value) => value.toString(16).padStart(2, '0')
    ).join('');
    if (hash === metadata.savedHash) return Infinity;
    // Content refused with a 409 is sent again on this same schedule: Docs
    // restoring its last checkpoint clears the conflict without any edit in
    // the room. A conflict that has not cleared is refused again, so the
    // change made in Docs is never overwritten.
    // The first final attempt runs as soon as no editor is left: throttling
    // and backoff from editing-time failures never delay the end-of-meeting
    // save, but end saves stay END_SAVE_GAP_MS apart. Later attempts follow
    // the reserved final-save schedule.
    if (!ending || metadata.checkpointRetry) {
      if (Date.now() < metadata.checkpointAt) return metadata.checkpointAt;
    } else if (Date.now() < endSaveReadyAt(metadata))
      return endSaveReadyAt(metadata);
    if (ending) {
      const retry = metadata.checkpointRetry ?? {
        attempts: 0,
        expiresAt: Date.now() + FINAL_SAVE_WINDOW_MS,
      };
      const reserved = {
        ...metadata,
        checkpointAt:
          Date.now() +
          (FINAL_SAVE_DELAYS_MS[retry.attempts] ?? FINAL_SAVE_WINDOW_MS),
        checkpointRetry: { ...retry, attempts: retry.attempts + 1 },
        endSaveAt: Date.now(),
      };
      // Failed persistence must not spend provider work or replenish attempts.
      await this.state.storage.put('metadata', reserved);
      Object.assign(metadata, reserved);
    }
    // An editing-time request is stored with the write after it, so an
    // eviction during the request costs at most one more request.
    else metadata.editSaveAt = Date.now();
    const exp = Math.floor(Date.now() / 1000) + 30;
    const token = signRealtimePayload(
      {
        aud: 'tuturuuu.channels',
        kind: 'document-checkpoint',
        version,
        topic: metadata.topic,
        userId: metadata.ownerId,
        ownerId: metadata.ownerId,
        documentId: metadata.documentId,
        role: 'editor',
        exp,
      },
      this.env.MEET_REALTIME_TOKEN_SECRET
    );
    let failure: DocumentCheckpointStatus = 'deferred';
    try {
      const base = new URL(
        this.env.PLATFORM_API_BASE_URL ?? 'https://tuturuuu.com'
      );
      if (
        base.protocol !== 'https:' &&
        !(
          base.protocol === 'http:' &&
          ['127.0.0.1', 'localhost'].includes(base.hostname)
        )
      )
        throw new Error('Invalid checkpoint endpoint');
      // Workers send no User-Agent; the platform API proxy rejects anonymous
      // API requests without one, so the service identity must be explicit.
      const response = await fetch(
        new URL('/api/v1/realtime/documents/checkpoint', base),
        {
          method: 'POST',
          headers: serviceRequestHeaders(token),
          body: JSON.stringify({ state: Array.from(update), hash }),
          signal: AbortSignal.timeout(15000),
          redirect: 'manual',
        }
      );
      const answer = await response.text();
      if (response.status === 409) failure = 'conflict';
      if (!response.ok)
        throw new Error(`Document checkpoint failed (${response.status})`);
      // A stored revision ahead of this version means nothing was written.
      if (staleAnswer(answer, version)) {
        failure = 'conflict';
        throw new Error('Document checkpoint stale');
      }
      metadata.savedHash = hash;
      metadata.checkpointStatus = 'saved';
      metadata.checkpointFailures = 0;
      delete metadata.checkpointRetry;
    } catch (error) {
      metadata.checkpointFailures = (metadata.checkpointFailures ?? 0) + 1;
      metadata.checkpointStatus = failure;
      const offline = metadata.checkpointRetry;
      // With nobody left, nothing in the room can change before a person
      // does, so a conflict ends the final save. An editor back in the room
      // resumes retries on the editing schedule.
      if (offline && failure === 'conflict')
        offline.attempts = FINAL_SAVE_ATTEMPTS;
      // The room keeps the state it could not save and says so; it is never
      // dropped. An editor joining again starts a new final save.
      if (offline && finalSaveStopped(metadata)) {
        if (failure !== 'conflict') metadata.checkpointStatus = 'unsaved';
        console.error('Meeting document left unsaved', {
          topic: metadata.topic,
          status: metadata.checkpointStatus,
          attempts: offline.attempts,
          reason: error instanceof Error ? error.message : 'unknown',
        });
      } else
        console.warn('Meeting document checkpoint deferred', {
          status: failure,
          failures: metadata.checkpointFailures,
          reason: error instanceof Error ? error.message : 'unknown',
        });
    }
    this.broadcast({
      type: 'broadcast',
      event: DOCUMENT_CHECKPOINT_EVENT,
      payload: { status: metadata.checkpointStatus, version },
    });
    metadata.checkpointAt = Math.max(
      metadata.checkpointAt,
      Date.now() +
        Math.min(
          60000,
          10000 * 2 ** Math.min(metadata.checkpointFailures ?? 0, 3)
        )
    );
    await this.state.storage.put({
      metadata,
      document: Y.encodeStateAsUpdate(this.doc),
    });
    const left = !this.hasActiveEditor();
    if (left && finalSaveStopped(metadata)) return Infinity;
    const unsaved = version !== metadata.version || metadata.savedHash !== hash;
    if (!unsaved) return Infinity;
    // The last editor left while this save ran: start the final save now.
    if (left && !metadata.checkpointRetry)
      return Math.max(Date.now(), endSaveReadyAt(metadata));
    return left
      ? Math.min(
          metadata.checkpointAt,
          metadata.checkpointRetry?.expiresAt ?? Infinity
        )
      : metadata.checkpointAt;
  }

  /** Editors with an open socket and a live ticket; closing sockets do not count. */
  private hasActiveEditor(exclude?: WebSocket) {
    return this.state.getWebSockets().some((socket) => {
      if (socket === exclude) return false;
      if (socket.readyState !== undefined && socket.readyState !== 1)
        return false;
      const { ticket } = socket.deserializeAttachment() as Attachment;
      return ticket.role === 'editor' && ticket.exp * 1000 > Date.now();
    });
  }
  private presenceState(exclude?: WebSocket) {
    const result: Record<string, Record<string, unknown>[]> = {};
    for (const socket of this.state.getWebSockets()) {
      if (socket === exclude) continue;
      const a = socket.deserializeAttachment() as Attachment;
      if (!a.presence || a.ticket.exp * 1000 <= Date.now()) continue;
      const presence = result[a.ticket.userId] ?? [];
      result[a.ticket.userId] = presence;
      presence.push({
        ...a.presence,
        presence_ref: a.id,
      });
    }
    return result;
  }
  private broadcast(message: unknown, exclude?: WebSocket) {
    for (const socket of this.state.getWebSockets()) {
      if (socket === exclude) continue;
      const a = socket.deserializeAttachment() as Attachment;
      if (a.ticket.exp * 1000 > Date.now()) this.send(socket, message);
    }
  }
  private send(socket: WebSocket, message: unknown) {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      socket.close(1011, 'Connection unavailable');
    }
  }
}
