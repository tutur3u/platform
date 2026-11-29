import { planRetryReservation } from '@tuturuuu/realtime/core/retry-budget';
import {
  DOCS_SNAPSHOT_BYTES,
  type DocsScope,
  type DocsTicket,
  docsPilotDocuments,
  docsRoomKey,
  readDocsBytes,
  Y,
} from '@tuturuuu/realtime/documents/server';
import { callPlatform, type Env } from './service';
import type { Metadata } from './room-metadata';
import { mergeSnapshot, snapshotResponse } from './snapshot';
import { DocsSockets, MAX_SOCKETS } from './sockets';

const MAX_JOINS = 240;
const MAX_UPDATES = 12_000;
const MAX_UPDATE_BYTES = 16 * 1024 * 1024;
const CHECKPOINT_MS = 30_000;
const retryPolicy = {
  maxAttempts: 3,
  maxAgeMs: 120_000,
  delayMs: CHECKPOINT_MS,
};

type Pending = { socket: WebSocket; id: number; update: Uint8Array };

export class DocsRoom implements DurableObject {
  private meta?: Metadata;
  private durable?: Uint8Array<ArrayBuffer>;
  private candidate?: Uint8Array<ArrayBuffer>;
  private pending: Pending[] = [];
  private pendingBytes = 0;
  private flushAt = Infinity;
  private publishing = false;
  private alarmAt: number | null = null;
  private sockets: DocsSockets;
  private allowedIds: Set<string>;
  private stopping?: Promise<Response>;
  private flushKeepalive?: ReturnType<typeof setTimeout>;

  constructor(
    private state: DurableObjectState,
    private env: Env
  ) {
    this.allowedIds = docsPilotDocuments(env.DOCS_REALTIME_DOCUMENT_IDS);
    this.sockets = new DocsSockets(state, () => this.active());
    void state.blockConcurrencyWhile(async () => {
      this.meta = await state.storage.get<Metadata>('meta');
      this.durable =
        await state.storage.get<Uint8Array<ArrayBuffer>>('snapshot');
      this.alarmAt = await state.storage.getAlarm();
    });
  }

  private active(now = Date.now()) {
    return (
      this.env.DOCS_REALTIME_ENABLED === 'true' &&
      this.meta &&
      !this.meta.stopped &&
      this.meta.expiresAt > now &&
      this.allowedIds.has(this.meta.document)
    );
  }

  async fetch(request: Request) {
    const [, operation, workspace, document, epoch] = new URL(
      request.url
    ).pathname.split('/');
    const scope = { workspace: workspace!, document: document!, epoch: epoch! };
    if (operation === 'stop' || operation === 'recover') {
      this.stopping ??= this.stop(scope).finally(() => {
        this.stopping = undefined;
      });
      const stopped = await this.stopping;
      if (operation !== 'recover' || !stopped.ok) return stopped.clone();
      if (!this.meta || (!this.durable && !this.meta.unseeded))
        return new Response(null, { status: 409 });
      return new Response(null, {
        status: await callPlatform(
          this.env,
          scope,
          'stop',
          this.durable,
          this.durable ? this.meta.cursor : -1
        ),
      });
    }
    if (operation === 'snapshot') {
      if (!this.meta?.fenced || !this.durable)
        return new Response(null, { status: 409 });
      return snapshotResponse(
        this.durable,
        this.meta.cursor,
        this.meta.published
      );
    }
    if (operation === 'initialize') {
      if (this.meta)
        return new Response(null, { status: this.active() ? 204 : 409 });
      const expiresAt = Number(request.headers.get('x-docs-expiry'));
      if (
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= Date.now() ||
        expiresAt > Date.now() + 86_400_000
      )
        return new Response(null, { status: 400 });
      const seed = await readDocsBytes(request, DOCS_SNAPSHOT_BYTES);
      if (!seed?.length) return new Response(null, { status: 400 });
      if (this.meta)
        return new Response(null, { status: this.active() ? 204 : 409 });
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, seed);
      } catch {
        return new Response(null, { status: 400 });
      } finally {
        doc.destroy();
      }
      const meta = {
        ...scope,
        expiresAt,
        stopped: false,
        fenced: false,
        joins: 0,
        updates: 0,
        bytes: 0,
        cursor: 0,
        published: 0,
        checkpointAt: 0,
      };
      await this.state.storage.put({ meta, snapshot: seed });
      this.meta = meta;
      this.durable = seed;
      return new Response(null, { status: 204 });
    }
    const ticket = JSON.parse(
      request.headers.get('x-docs-ticket') ?? 'null'
    ) as DocsTicket | null;
    if (
      !ticket ||
      !this.active() ||
      !this.meta ||
      !this.durable ||
      docsRoomKey(ticket) !== docsRoomKey(this.meta) ||
      ticket.exp * 1000 <= Date.now()
    )
      return new Response(null, { status: 409 });
    this.sockets.expire();
    if (
      this.meta.joins >= MAX_JOINS ||
      this.meta.blocked ||
      this.sockets.count >= MAX_SOCKETS
    )
      return new Response(null, { status: 429 });
    this.meta.joins++;
    await this.state.storage.put('meta', this.meta);
    const response = this.sockets.open(ticket, {
      update: Array.from(this.durable),
      cursor: this.meta.cursor,
      published: this.meta.published,
    });
    await this.schedule();
    return response;
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    const meta = this.meta;
    if (!meta) return this.sockets.close(socket, 'Room closed');
    try {
      const received = this.sockets.receive(
        socket,
        message,
        meta,
        this.env.DOCS_REALTIME_TICKET_SECRET
      );
      if (received?.kind === 'renewed') return this.schedule();
      if (!received) return;
      const { id, update } = received;
      if (
        !this.durable ||
        meta.blocked ||
        meta.updates + this.pending.length >= MAX_UPDATES ||
        meta.bytes + this.pendingBytes + update.length > MAX_UPDATE_BYTES
      ) {
        this.sockets.send(socket, 'docs-unavailable', null);
        return this.sockets.close(socket, 'Room capacity');
      }
      const current = this.candidate ?? this.durable;
      const next = mergeSnapshot(current, update);
      if (
        !this.candidate &&
        next.length === current.length &&
        next.every((byte, index) => byte === current[index])
      ) {
        this.sockets.send(socket, 'docs-ack', { id, cursor: meta.cursor });
        return;
      }
      this.candidate = next;
      this.pending.push({ socket, id, update });
      this.pendingBytes += update.length;
      this.flushAt = Math.min(this.flushAt, Date.now() + 1000);
      // Prevent socket hibernation from discarding a batch before its alarm.
      this.flushKeepalive ??= setTimeout(() => {
        this.flushKeepalive = undefined;
      }, 1500);
      await this.schedule();
    } catch {
      this.sockets.close(socket, 'Invalid frame');
    }
  }

  async webSocketClose(socket: WebSocket) {
    this.sockets.removePresence(socket);
    await this.schedule();
  }

  async webSocketError(socket: WebSocket) {
    this.sockets.close(socket, 'Socket error');
    await this.schedule();
  }

  private deadline(meta = this.meta, flushAt = this.flushAt) {
    let next = Infinity;
    if (meta && this.active()) {
      const expiry = this.sockets.deadline();
      const publish =
        !meta.blocked && meta.cursor > meta.published
          ? meta.checkpointAt
          : Infinity;
      next = Math.min(expiry, publish, flushAt);
      if (next < Infinity) next = Math.min(meta.expiresAt, next);
    }
    return next;
  }

  private async schedule() {
    const next = this.deadline();
    if (next === Infinity) {
      if (this.alarmAt !== null) {
        this.alarmAt = null;
        await this.state.storage.deleteAlarm();
      }
    } else if (next !== this.alarmAt) {
      this.alarmAt = next;
      await this.state.storage.setAlarm(next);
    }
  }

  async alarm() {
    this.alarmAt = null;
    this.sockets.expire();
    if (!this.active() || !this.meta) return;
    if (this.candidate && this.flushAt <= Date.now()) {
      const pending = this.pending;
      const snapshot = this.candidate;
      const meta = this.meta;
      const flushed = {
        ...meta,
        bytes: meta.bytes + this.pendingBytes,
        updates: meta.updates + pending.length,
        cursor: meta.cursor + 1,
      };
      if (flushed.cursor === flushed.published + 1 && !flushed.retry)
        flushed.checkpointAt = Math.max(
          flushed.checkpointAt,
          Date.now() + CHECKPOINT_MS
        );
      const next = this.deadline(flushed, Infinity);
      await this.state.storage.transaction(async (tx) => {
        await tx.put({ snapshot, meta: flushed });
        if (next < Infinity) await tx.setAlarm(next);
      });
      // Reconnects and replay acknowledgments can expose only committed state.
      Object.assign(meta, flushed);
      this.durable = snapshot;
      clearTimeout(this.flushKeepalive);
      this.flushKeepalive = undefined;
      this.pendingBytes = 0;
      this.pending = [];
      this.candidate = undefined;
      this.flushAt = Infinity;
      if (next < Infinity) this.alarmAt = next;
      for (const update of pending)
        this.sockets.broadcast(
          'docs-delta',
          { update: Array.from(update.update), cursor: meta.cursor },
          update.socket
        );
      for (const { socket, id } of pending) {
        this.sockets.send(socket, 'docs-ack', { id, cursor: meta.cursor });
      }
    }
    await this.checkpoint();
    await this.schedule();
  }

  private async checkpoint() {
    const meta = this.meta;
    const snapshot = this.durable;
    const now = Date.now();
    if (
      !this.active(now) ||
      !meta ||
      !snapshot ||
      this.publishing ||
      meta.blocked ||
      meta.published === meta.cursor ||
      now < meta.checkpointAt
    )
      return;
    const plan = planRetryReservation(meta.retry, now, retryPolicy);
    if (plan.kind !== 'reserve') {
      meta.blocked = plan.kind === 'stop';
      if (plan.kind === 'wait') meta.checkpointAt = plan.at;
      await this.state.storage.put('meta', meta);
      if (meta.blocked) this.exhaust();
      return;
    }
    this.publishing = true;
    const cursor = meta.cursor;
    meta.retry = plan.reservation;
    meta.checkpointAt = plan.reservation.nextAt;
    await this.state.storage.transaction(async (tx) => {
      await tx.put('meta', meta);
      await tx.setAlarm(Math.min(meta.expiresAt, meta.checkpointAt));
    });
    this.alarmAt = Math.min(meta.expiresAt, meta.checkpointAt);
    await this.schedule();
    const status = this.active()
      ? await callPlatform(this.env, meta, 'publish', snapshot, cursor)
      : 409;
    this.publishing = false;
    if (!this.active()) return;
    if (status === 204) {
      meta.published = cursor;
      meta.retry = undefined;
      meta.checkpointAt = Date.now() + CHECKPOINT_MS;
      await this.state.storage.put('meta', meta);
      this.sockets.broadcast('document-checkpoint', {
        status: 'saved',
        version: cursor,
      });
    } else {
      meta.blocked =
        status < 500 || plan.reservation.attempts >= retryPolicy.maxAttempts;
      await this.state.storage.put('meta', meta);
      this.sockets.broadcast('document-checkpoint', {
        status: meta.blocked ? 'conflict' : 'deferred',
        version: cursor,
      });
      if (meta.blocked) this.exhaust();
    }
  }

  private exhaust() {
    this.sockets.broadcast('docs-unavailable', null);
    this.sockets.closeAll('Room capacity');
  }

  private async stop(scope: DocsScope) {
    const meta = this.meta ?? {
      ...scope,
      unseeded: true,
      expiresAt: Date.now(),
      joins: 0,
      updates: 0,
      bytes: 0,
      cursor: 0,
      published: 0,
      checkpointAt: 0,
      stopped: true,
      fenced: false,
    };
    if (meta.fenced) return new Response(null, { status: 204 });
    meta.stopped = true;
    this.meta = meta;
    clearTimeout(this.flushKeepalive);
    this.flushKeepalive = undefined;
    this.pending = [];
    this.pendingBytes = 0;
    this.candidate = undefined;
    this.flushAt = Infinity;
    await this.state.storage.put('meta', meta);
    await this.state.storage.deleteAlarm();
    this.alarmAt = null;
    this.sockets.expire();
    const status = await callPlatform(this.env, scope, 'stop');
    if (status === 204) {
      meta.fenced = true;
      await this.state.storage.put('meta', meta);
    }
    return new Response(null, { status });
  }
}
