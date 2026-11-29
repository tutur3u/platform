import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { RealtimeChannel } from '../channels';
import { documentCheckpointSchema } from './checkpoint';
import {
  DOCS_AWARENESS_BYTES,
  DOCS_SNAPSHOT_BYTES,
  DOCS_UPDATE_BYTES,
} from './docs-protocol';

export type DocsSyncState =
  | 'connecting'
  | 'published'
  | 'durable'
  | 'sending'
  | 'offline'
  | 'unavailable';

function bytes(payload: unknown, max: number) {
  return Array.isArray(payload) &&
    payload.length <= max &&
    payload.every(
      (value) => Number.isInteger(value) && value >= 0 && value <= 255
    )
    ? Uint8Array.from(payload)
    : null;
}

export class DocsDocumentProvider {
  readonly awareness: Awareness;
  private mirror = new Y.Doc();
  private online = false;
  private loaded = false;
  private ready = false;
  private stopped = false;
  private changed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private timeout?: ReturnType<typeof setTimeout>;
  private pending?: { id: number; update: Uint8Array };
  private id = 0;
  private cursor = 0;
  private published = 0;

  constructor(
    readonly doc: Y.Doc,
    private channel: RealtimeChannel,
    private onStatus: (
      status: DocsSyncState,
      loaded: boolean,
      unsent: boolean
    ) => void
  ) {
    this.awareness = new Awareness(doc);
    doc.on('update', this.onUpdate);
    this.awareness.on('update', this.onAwareness);
    channel
      .on<{ update: unknown; cursor: number; published: number }>(
        'broadcast',
        { event: 'docs-snapshot' },
        ({ payload }) => {
          if (this.stopped) return;
          const update = bytes(payload?.update, DOCS_SNAPSHOT_BYTES);
          if (!update) return this.unavailable();
          this.mirror.destroy();
          this.mirror = new Y.Doc();
          this.apply(update);
          this.cursor = payload.cursor;
          this.published = payload.published;
          this.loaded = true;
          this.ready = true;
          this.refresh();
          this.schedule();
        }
      )
      .on<{ update: unknown; cursor: number }>(
        'broadcast',
        { event: 'docs-delta' },
        ({ payload }) => {
          const update = bytes(payload?.update, DOCS_UPDATE_BYTES);
          if (this.stopped || !update) return;
          this.apply(update);
          this.cursor = Math.max(this.cursor, payload.cursor);
          this.refresh();
        }
      )
      .on<{ id: number; cursor: number }>(
        'broadcast',
        { event: 'docs-ack' },
        ({ payload }) => {
          if (this.stopped || !this.pending || this.pending.id !== payload?.id)
            return;
          Y.applyUpdate(this.mirror, this.pending.update);
          this.pending = undefined;
          clearTimeout(this.timeout);
          this.cursor = Math.max(this.cursor, payload.cursor);
          this.refresh();
          this.schedule();
        }
      )
      .on('broadcast', { event: 'document-checkpoint' }, ({ payload }) => {
        const checkpoint = documentCheckpointSchema.safeParse(payload);
        if (
          !this.stopped &&
          checkpoint.success &&
          checkpoint.data.status === 'saved'
        ) {
          this.published = Math.max(this.published, checkpoint.data.version);
          this.refresh();
        }
      })
      .on('broadcast', { event: 'awareness' }, ({ payload }) => {
        const update = bytes(payload, DOCS_AWARENESS_BYTES);
        if (!this.stopped && update)
          applyAwarenessUpdate(this.awareness, update, this);
      })
      .on('broadcast', { event: 'docs-unavailable' }, () => this.unavailable())
      .subscribe((status) => {
        if (this.stopped) return;
        if (status === 'TIMED_OUT') return this.unavailable();
        this.online = status === 'SUBSCRIBED';
        if (this.online) {
          this.schedule();
        } else {
          this.ready = false;
          this.clearPending();
          removeAwarenessStates(
            this.awareness,
            [...this.awareness.getStates().keys()].filter(
              (id) => id !== doc.clientID
            ),
            this
          );
        }
        this.refresh();
      });
  }

  private apply(update: Uint8Array) {
    Y.applyUpdate(this.mirror, update);
    Y.applyUpdate(this.doc, update, this);
  }

  private onUpdate = (_update: Uint8Array, origin: unknown) => {
    if (origin === this || this.stopped) return;
    this.changed = true;
    this.refresh();
    this.schedule();
  };

  private onAwareness = (_changes: unknown, origin: unknown) => {
    if (origin !== this) this.schedule();
  };

  private schedule() {
    if (this.timer || this.stopped || !this.online || !this.ready) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, 150);
  }

  private async flush() {
    if (this.stopped || !this.online || !this.ready) return;
    try {
      if (this.changed && !this.pending) {
        const update = Y.encodeStateAsUpdate(
          this.doc,
          Y.encodeStateVector(this.mirror)
        );
        if (update.length > DOCS_UPDATE_BYTES) return this.unavailable();
        this.changed = false;
        this.pending = { id: ++this.id, update };
        this.timeout = setTimeout(() => this.unavailable(), 10_000);
        await this.channel.send({
          type: 'broadcast',
          event: 'docs-update',
          payload: { id: this.id, update: Array.from(update) },
        });
      }
      if (!this.stopped && this.online)
        await this.channel.send({
          type: 'broadcast',
          event: 'awareness',
          payload: Array.from(
            encodeAwarenessUpdate(this.awareness, [this.doc.clientID])
          ),
        });
    } catch {
      this.unavailable();
    }
  }

  private clearPending() {
    clearTimeout(this.timeout);
    this.changed ||= !!this.pending;
    this.pending = undefined;
  }

  private refresh() {
    const unsent = this.changed || !!this.pending;
    const status = this.stopped
      ? 'unavailable'
      : !this.loaded
        ? 'connecting'
        : !this.online
          ? 'offline'
          : unsent
            ? 'sending'
            : this.published < this.cursor
              ? 'durable'
              : 'published';
    this.onStatus(status, this.loaded, unsent);
  }

  unavailable() {
    if (this.stopped) return;
    this.stopped = true;
    this.clearPending();
    clearTimeout(this.timer);
    void this.channel.unsubscribe();
    this.refresh();
  }

  destroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.timeout);
    this.doc.off('update', this.onUpdate);
    this.awareness.off('update', this.onAwareness);
    this.awareness.destroy();
    this.mirror.destroy();
    void this.channel.unsubscribe();
  }
}
