import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { RealtimeChannel } from '../channels';
import {
  DOCUMENT_CHECKPOINT_EVENT,
  DOCUMENT_STATE_BYTES,
  type DocumentCheckpointStatus,
  documentCheckpointSchema,
} from './checkpoint';
/** The room closes with this code when an update would outgrow the document. */
const DOCUMENT_TOO_LARGE_CODE = 1009;

/**
 * The document without the content of deleted text, which the local undo
 * history retains and the room does not.
 */
function compactState(doc: Y.Doc) {
  const copy = new Y.Doc();
  try {
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    return Y.encodeStateAsUpdate(copy);
  } finally {
    copy.destroy();
  }
}

/** Shared rich-text/code CRDT transport; persistence belongs to the room authority. */
export class CloudflareDocumentProvider {
  readonly awareness: Awareness;
  private pendingUpdates: Uint8Array[] = [];
  private pendingClients = new Set<number>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private connected = false;
  /** Upper bound of the encoded state, so most edits need no measuring. */
  private stateBytes = Infinity;
  /** The compact size the room last refused; the same size is not resent. */
  private refusedBytes = Infinity;
  private full = false;
  constructor(
    readonly doc: Y.Doc,
    private channel: RealtimeChannel,
    private onStatus?: (connected: boolean) => void,
    private onCheckpoint?: (status: DocumentCheckpointStatus) => void,
    onInitialConnectionFailed?: () => void,
    /**
     * True while the document is too large to store: local edits are kept
     * here and sent once it is short enough again.
     */
    private onFull?: (full: boolean) => void
  ) {
    this.awareness = new Awareness(doc);
    let hasConnected = false;
    doc.on('update', this.documentUpdate);
    this.awareness.on('update', this.awarenessUpdate);
    channel
      .on('broadcast', { event: DOCUMENT_CHECKPOINT_EVENT }, ({ payload }) => {
        const parsed = documentCheckpointSchema.safeParse(payload);
        if (parsed.success && !this.closed)
          this.onCheckpoint?.(parsed.data.status);
      })
      .on<number[]>('broadcast', { event: 'message' }, ({ payload }) => {
        if (!this.validBytes(payload)) return;
        try {
          Y.applyUpdate(doc, Uint8Array.from(payload), this);
        } catch {
          this.onStatus?.(false);
        }
      })
      .on<number[]>('broadcast', { event: 'awareness' }, ({ payload }) => {
        if (!this.validBytes(payload, 16384)) return;
        try {
          applyAwarenessUpdate(this.awareness, Uint8Array.from(payload), this);
        } catch {
          /* Invalid remote awareness is ignored. */
        }
      })
      .subscribe((status) => {
        if (this.closed) return;
        if (
          status === 'CLOSED' &&
          channel.closeCode === DOCUMENT_TOO_LARGE_CODE
        )
          this.refusedBytes = compactState(doc).length;
        this.connected = status === 'SUBSCRIBED';
        this.onStatus?.(this.connected);
        if (status === 'TIMED_OUT' && !hasConnected)
          onInitialConnectionFailed?.();
        if (this.connected) {
          hasConnected = true;
          // Reconcile retained offline edits with the durable server state.
          const state = Y.encodeStateAsUpdate(doc);
          this.stateBytes = state.length;
          this.pendingUpdates = [state];
          this.pendingClients.add(doc.clientID);
          this.scheduleFlush();
        }
      });
  }
  private validBytes(
    payload: unknown,
    max = DOCUMENT_STATE_BYTES
  ): payload is number[] {
    return (
      Array.isArray(payload) &&
      payload.length <= max &&
      payload.every(
        (value) => Number.isInteger(value) && value >= 0 && value <= 255
      )
    );
  }
  private documentUpdate = (update: Uint8Array, origin: unknown) => {
    if (this.closed) return;
    this.stateBytes += update.length;
    if (origin === this) {
      // Someone else may have made room for the edits waiting here.
      if (this.full) this.scheduleFlush();
      return;
    }
    this.pendingUpdates.push(update);
    if (this.pendingUpdates.length >= 16)
      this.pendingUpdates = [Y.mergeUpdates(this.pendingUpdates)];
    this.scheduleFlush();
  };
  private awarenessUpdate = (
    {
      added,
      updated,
      removed,
    }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) => {
    if (origin === this || this.closed) return;
    for (const id of [...added, ...updated, ...removed])
      this.pendingClients.add(id);
    this.scheduleFlush();
  };
  private fits() {
    if (this.refusedBytes === Infinity) {
      if (this.stateBytes <= DOCUMENT_STATE_BYTES) return true;
      this.stateBytes = Y.encodeStateAsUpdate(this.doc).length;
      if (this.stateBytes <= DOCUMENT_STATE_BYTES) return true;
    }
    this.stateBytes = compactState(this.doc).length;
    const fits =
      this.stateBytes <= DOCUMENT_STATE_BYTES &&
      this.stateBytes < this.refusedBytes;
    // Another refusal closes the connection and records its own size.
    if (fits) this.refusedBytes = Infinity;
    return fits;
  }
  private setFull(full: boolean) {
    if (this.full === full) return;
    this.full = full;
    this.onFull?.(full);
  }
  private scheduleFlush() {
    if (this.flushTimer || !this.connected || this.closed) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 50);
  }
  async flush() {
    if (!this.connected || this.closed) return;
    // An update that outgrows the document would only close the connection,
    // again after every reconnect: hold it while cursors keep flowing.
    if (this.pendingUpdates.length) this.setFull(!this.fits());
    const updates = this.full ? [] : this.pendingUpdates;
    const clients = [...this.pendingClients];
    if (!this.full) this.pendingUpdates = [];
    this.pendingClients.clear();
    try {
      if (updates.length) {
        const update = Y.mergeUpdates(updates);
        await this.channel.send({
          type: 'broadcast',
          event: 'message',
          payload: Array.from(
            update.length > DOCUMENT_STATE_BYTES
              ? compactState(this.doc)
              : update
          ),
        });
      }
      if (clients.length)
        await this.channel.send({
          type: 'broadcast',
          event: 'awareness',
          payload: Array.from(encodeAwarenessUpdate(this.awareness, clients)),
        });
    } catch {
      this.pendingUpdates.unshift(...updates);
      for (const id of clients) this.pendingClients.add(id);
      this.connected = false;
      this.onStatus?.(false);
    }
  }
  async destroy() {
    if (this.closed) return;
    this.awareness.setLocalState(null);
    await this.flush();
    this.closed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.doc.off('update', this.documentUpdate);
    this.awareness.off('update', this.awarenessUpdate);
    this.awareness.destroy();
    await this.channel.unsubscribe();
  }
}
