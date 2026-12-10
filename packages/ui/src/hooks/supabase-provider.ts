import {
  createRealtimeClient,
  type RealtimeChannel,
} from '@tuturuuu/internal-api/realtime';
import type { SupabaseClient } from '@tuturuuu/supabase/next/client';
import debug from 'debug';
import { EventEmitter } from 'eventemitter3';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { DocumentHydration } from './collaboration-document-hydration';
import {
  type CollaborationFailure,
  describeHydrationFailure,
  handleChannelStatus,
  isDomReconciliationError,
  MAX_HYDRATION_ATTEMPTS,
  MAX_OFFLINE_CYCLES,
  OFFLINE_RETRY_DELAY_MS,
  RetryTimer,
  type SupabaseProviderConnectionState,
  warnCollaborationFailure,
  watchPageVisibility,
} from './supabase-provider-connection';
import {
  loadSupabaseDocumentState,
  writeDocumentState,
} from './supabase-provider-persistence';
import { isPageVisible } from './use-page-visibility';

export const SUPABASE_PROVIDER_SYNC_ORIGIN = Symbol.for(
  'tuturuuu.supabase-provider.sync-origin'
);

export interface SupabaseProviderConfig {
  channel: string;
  tableName: string;
  columnName: string;
  idName?: string;
  id: string | number;
  awareness?: awarenessProtocol.Awareness;
  resyncInterval?: number | false;
  saveDebounceMs?: number; // Debounce time for database saves (default: 1000ms)
  broadcastDebounceMs?: number; // Debounce time for broadcasting updates (0 = immediate, default: 0)
  loadState?: () => Promise<number[] | null>;
  saveState?: (state: number[]) => Promise<boolean | undefined>;
  ownsDocument?: boolean;
}

export type {
  CollaborationFailure,
  SupabaseProviderConnectionState,
} from './supabase-provider-connection';
export { describeHydrationFailure } from './supabase-provider-connection';

export default class SupabaseProvider extends EventEmitter {
  public awareness: awarenessProtocol.Awareness;
  public connected = false;
  public connectionState: SupabaseProviderConnectionState = 'connecting';
  /** The most recent live-sync failure, typed; cleared once connected. */
  public lastJoinFailure: CollaborationFailure | null = null;
  private readonly hydrationRetry = new RetryTimer(MAX_HYDRATION_ATTEMPTS);
  public hydrated = false;
  private connectionGeneration = 0;
  private hydration: DocumentHydration;
  private channel: RealtimeChannel | null = null;
  private realtime = createRealtimeClient();
  private pendingAwarenessClients = new Set<number>();

  private _synced: boolean = false;
  private resyncInterval: NodeJS.Timeout | undefined;
  private saveTimeout: NodeJS.Timeout | undefined;
  private readonly reconnectRetry = new RetryTimer(10); // 1 s doubling to 30 s
  private resumeOnVisible = false;
  private readonly offlineRetry = new RetryTimer(
    MAX_OFFLINE_CYCLES,
    OFFLINE_RETRY_DELAY_MS,
    OFFLINE_RETRY_DELAY_MS
  );
  protected logger: debug.Debugger;
  public readonly id: number;

  public version: number = 0;
  private readonly saveDebounceMs: number = 1000; // Default debounce time
  private readonly broadcastDebounceMs: number = 0; // Default: immediate
  private broadcastDebounceTimeout: NodeJS.Timeout | undefined;
  private pendingBroadcastUpdate: Uint8Array | undefined;
  public destroyed: boolean = false;
  private _dirty: boolean = false; // Set on local edits, cleared after resync
  private awarenessDebounceTimeout: NodeJS.Timeout | undefined;
  private stopVisibilityWatch: (() => void) | undefined;
  private readonly boundAwarenessUpdate: (
    data: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) => void;
  private readonly boundDocumentUpdate: (
    update: Uint8Array,
    origin: unknown
  ) => void;
  private readonly boundRemoveSelfFromAwarenessOnUnload: () => void;
  private readonly processExitHandler: () => void;

  private setConnectionState(state: SupabaseProviderConnectionState) {
    if (this.connectionState === state) return;
    this.connectionState = state;
    this.emit('connection-state', state);
  }

  isOnline(online?: boolean): boolean {
    if (!online && online !== false) return this.connected;
    this.connected = online;
    return this.connected;
  }

  onDocumentUpdate(update: Uint8Array, origin: unknown) {
    if (origin === this || origin === SUPABASE_PROVIDER_SYNC_ORIGIN) {
      return;
    }

    if (!this.connected || this.destroyed) {
      return;
    }

    if (!update || update.length === 0) {
      return;
    }

    this._dirty = true;
    this.synced = false;

    this.logger(
      `document updated locally (${update.length} bytes), broadcasting update to peers`
    );

    if (this.broadcastDebounceMs > 0) {
      this.pendingBroadcastUpdate = this.pendingBroadcastUpdate
        ? Y.mergeUpdates([this.pendingBroadcastUpdate, update])
        : update;

      if (this.broadcastDebounceTimeout) {
        clearTimeout(this.broadcastDebounceTimeout);
      }
      this.broadcastDebounceTimeout = setTimeout(() => {
        const pendingUpdate = this.pendingBroadcastUpdate;
        this.pendingBroadcastUpdate = undefined;
        this.broadcastDebounceTimeout = undefined;

        if (pendingUpdate && pendingUpdate.length > 0) {
          this.emit('message', pendingUpdate);
        }
      }, this.broadcastDebounceMs);
    } else {
      this.emit('message', update);
    }

    this.debouncedSave(); // Use debounced save instead of immediate
  }

  debouncedSave() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }

    this.saveTimeout = setTimeout(() => {
      this.saveTimeout = undefined;
      void this.save();
    }, this.saveDebounceMs);
  }

  async flushSave() {
    if (this.broadcastDebounceTimeout) {
      clearTimeout(this.broadcastDebounceTimeout);
      this.broadcastDebounceTimeout = undefined;
      this.pendingBroadcastUpdate = undefined;

      const update = Y.encodeStateAsUpdate(this.doc);
      if (update && update.length > 0) {
        this.emit('message', update);
      }
    }

    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = undefined;
      await this.save();
    }
  }

  onAwarenessUpdate(
    {
      added,
      updated,
      removed,
    }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) {
    if (origin === this || this.destroyed) return;
    for (const id of [...added, ...updated, ...removed])
      this.pendingAwarenessClients.add(id);
    if (this.awarenessDebounceTimeout) return;
    this.awarenessDebounceTimeout = setTimeout(() => {
      this.awarenessDebounceTimeout = undefined;
      const clients = [...this.pendingAwarenessClients];
      this.pendingAwarenessClients.clear();
      this.emit(
        'awareness',
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients)
      );
    }, 150);
  }

  removeSelfFromAwarenessOnUnload() {
    this.flushSave();
    awarenessProtocol.removeAwarenessStates(
      this.awareness,
      [this.doc.clientID],
      'window unload'
    );
  }

  async save() {
    try {
      if (!this.connected || this.destroyed) {
        this.logger('skipping save - not connected or destroyed');
        return false;
      }

      const result = await writeDocumentState(
        Array.from(Y.encodeStateAsUpdate(this.doc)),
        this.config,
        this.supabase,
        this.logger
      );
      if (result === 'skipped') return false;
      if (result !== 'saved') {
        this.synced = false;
        if (result === 'custom_failed')
          this.emit('error', {
            message: 'Failed to save document state',
            channelError: null,
            channel: this.config.channel,
            status: 'SAVE_FAILED',
          });
        return false;
      }

      this.logger('save successful');
      this.synced = true;
      this.emit('save', this.version);
      return true;
    } catch (error: any) {
      this.logger('unexpected error during save:', error);
      console.error('Failed to save Yjs document:', {
        error,
        message: error?.message,
        taskId: this.config.id,
      });
      return false;
    }
  }

  private async onConnect() {
    this.reconnectRetry.reset();

    const generation = this.connectionGeneration;
    const loaded = await this.hydration.load();
    if (this.destroyed || generation !== this.connectionGeneration) return;
    if (!loaded) {
      // The channel is up but the durable read failed (e.g. a 504) or hung.
      // Without this retry the editor never went live and nothing retried.
      this.scheduleHydrationRetry(generation);
      return;
    }
    this.hydrationRetry.reset();
    this.offlineRetry.reset();

    this.isOnline(true);

    this.synced = true;

    this.lastJoinFailure = null;
    this.setConnectionState('connected');
    this.emit('status', [{ status: 'connected' }]);

    if (this.awareness.getLocalState() !== null) {
      const awarenessUpdate = awarenessProtocol.encodeAwarenessUpdate(
        this.awareness,
        [this.doc.clientID]
      );
      this.emit('awareness', awarenessUpdate);
    }
  }

  private applyUpdate(update: Uint8Array, origin?: any) {
    try {
      this.version++;
      Y.applyUpdate(this.doc, update, origin);
    } catch (error) {
      if (!isDomReconciliationError(error, this.logger)) throw error;
      this.emit('dom-error', error);
    }
  }

  private disconnect() {
    if (this.channel) {
      this.realtime.removeChannel(this.channel);
      this.channel = null;
    }
  }

  private connect() {
    // The provider owns the retry loop (scheduleReconnect). A channel that
    // also retried on its own doubled the join rate on every failure.
    this.channel = this.realtime.channel(this.config.channel, {
      maxReconnectAttempts: 0,
    });
    if (this.channel) {
      this.channel
        .on<number[]>('broadcast', { event: 'message' }, ({ payload }) => {
          this.onMessage(Uint8Array.from(payload), this);
        })
        .on<number[]>('broadcast', { event: 'awareness' }, ({ payload }) => {
          this.onAwareness(Uint8Array.from(payload));
        })
        .subscribe((status, err) =>
          handleChannelStatus(
            {
              channel: this.config.channel,
              attempt: this.reconnectRetry.attempts,
              logger: this.logger,
              onJoinFailure: (failure) => {
                this.lastJoinFailure = failure;
                this.emit('join-failure', failure);
              },
              onBlocked: () => this.setConnectionState('blocked'),
              onStopped: () => this.setConnectionState('stopped'),
              onConnect: () => this.emit('connect', this),
              onDisconnect: () => this.emit('disconnect', this),
              onError: (error) => this.emit('error', error),
            },
            status,
            err
          )
        );
    }
  }

  constructor(
    private doc: Y.Doc,
    private supabase: SupabaseClient,
    private config: SupabaseProviderConfig
  ) {
    super();

    this.boundAwarenessUpdate = this.onAwarenessUpdate.bind(this);
    this.boundDocumentUpdate = this.onDocumentUpdate.bind(this);
    this.boundRemoveSelfFromAwarenessOnUnload =
      this.removeSelfFromAwarenessOnUnload.bind(this);
    this.processExitHandler = () => {
      this.boundRemoveSelfFromAwarenessOnUnload();
    };

    this.awareness =
      this.config.awareness || new awarenessProtocol.Awareness(doc);

    this.config = config || {};
    this.id = doc.clientID;

    (this as any).saveDebounceMs = this.config.saveDebounceMs ?? 1000;
    (this as any).broadcastDebounceMs = this.config.broadcastDebounceMs ?? 0;

    this.supabase = supabase;
    this.on('connect', this.onConnect);
    this.on('disconnect', this.onDisconnect);

    this.logger = debug(`y-${doc.clientID}`);
    this.logger.enabled = true;

    this.hydration = new DocumentHydration({
      load:
        this.config.loadState ??
        (() => loadSupabaseDocumentState(this.supabase, this.config)),
      apply: (state) => Y.applyUpdate(this.doc, state, this),
      isActive: () => !this.destroyed,
      onLoaded: () => {
        this.hydrated = true;
        this.emit('hydrated');
      },
      onError: (error) => {
        const failure = describeHydrationFailure(error);
        this.lastJoinFailure = failure;
        warnCollaborationFailure(
          'document load failed',
          this.config.channel,
          failure,
          this.hydrationRetry.attempts
        );
        this.emit('join-failure', failure);
        this.emit('error', {
          message: 'Unable to load collaboration document',
          channel: this.config.channel,
          status: 'DOCUMENT_ERROR',
        });
      },
    });
    // Durable reads must not depend on a successful peer transport connection.
    void this.hydration.load();

    if (
      this.config.resyncInterval ||
      typeof this.config.resyncInterval === 'undefined'
    ) {
      if (this.config.resyncInterval && this.config.resyncInterval < 3000) {
        throw new Error('resync interval of less than 3 seconds');
      }
      const interval = this.config.resyncInterval || 30000;
      this.logger(
        `setting resync interval to every ${interval / 1000} seconds`
      );
      this.resyncInterval = setInterval(() => {
        if (!this.connected || this.destroyed) {
          this.logger('skipping resync - not connected or destroyed');
          return;
        }

        if (!isPageVisible() || !this._dirty) return;
        this._dirty = false;

        this.logger('resyncing (resync interval elapsed)');
        const update = Y.encodeStateAsUpdate(this.doc);
        if (!update || update.length === 0) {
          this.logger('skipping resync - empty update');
          return;
        }

        this.emit('message', update);
        this.channel?.send({
          type: 'broadcast',
          event: 'message',
          payload: Array.from(update),
        });
      }, interval);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener(
        'beforeunload',
        this.boundRemoveSelfFromAwarenessOnUnload
      );
    } else if (typeof process !== 'undefined') {
      process.on('exit', this.processExitHandler);
    }
    for (const event of ['awareness', 'message'] as const) {
      this.on(event, (update) => {
        if (!this.connected || !this.channel || this.destroyed) return;
        if (update && update.length > 0)
          this.channel.send({
            type: 'broadcast',
            event,
            payload: Array.from(update),
          });
      });
    }

    this.connect();

    this.stopVisibilityWatch = watchPageVisibility((visible) => {
      if (this.destroyed) return;
      if (!visible) {
        if (!this.reconnectRetry.pending) return;
        this.logger('page hidden during reconnect backoff — pausing timer');
        this.reconnectRetry.cancel();
        this.resumeOnVisible = true;
        return;
      }
      // Only a retry paused while hidden resumes, within its budget: a
      // visibility change never restarts a cycle or drops a join in flight.
      if (!this.resumeOnVisible || this.connected) return;
      this.resumeOnVisible = false;
      if (this.connectionState === 'offline') this.resetAndReconnect();
      else this.scheduleReconnect(true);
    });

    this.awareness.on('update', this.boundAwarenessUpdate);

    this.doc.on('update', this.boundDocumentUpdate);
  }

  get synced() {
    return this._synced;
  }

  set synced(state) {
    if (this._synced !== state) {
      this.logger('setting sync state to ', state);
      this._synced = state;
      this.emit('synced', [state]);
      this.emit('sync', [state]);
    }
  }

  public onConnecting() {
    if (!this.isOnline()) {
      this.emit('status', [{ status: 'connecting' }]);
    }
  }

  private scheduleReconnect(immediate = false) {
    if (this.destroyed || this.reconnectRetry.pending || this.autoRetryHalted())
      return;

    if (this.reconnectRetry.exhausted) {
      this.goOffline();
      return;
    }
    // A hidden tab waits, as a paused backoff does: becoming visible resumes.
    if (!isPageVisible()) return void (this.resumeOnVisible = true);

    const delay = this.reconnectRetry.schedule(
      () => {
        this.logger(`reconnect attempt ${this.reconnectRetry.attempts}`);
        this.disconnect();
        this.connect();
      },
      immediate ? null : Math.random() * 1000
    ); // up to 1 s jitter
    this.logger(
      `scheduling reconnect attempt ${this.reconnectRetry.attempts + 1} in ${Math.round(delay)}ms`
    );
  }

  private scheduleHydrationRetry(generation: number) {
    if (this.destroyed || this.hydrationRetry.pending) return;
    if (this.hydrationRetry.exhausted) {
      this.hydrationRetry.reset();
      this.goOffline();
      return;
    }
    if (this.connectionState === 'connecting')
      this.setConnectionState('reconnecting');
    this.hydrationRetry.schedule(() => {
      if (this.destroyed || generation !== this.connectionGeneration) return;
      void this.onConnect();
    });
  }

  /** `blocked` and `stopped` wait for a manual retry. */
  private autoRetryHalted() {
    return (
      this.connectionState === 'blocked' || this.connectionState === 'stopped'
    );
  }

  /** The backoff budget is spent: run a slow cycle, or stop at the cap. */
  private goOffline() {
    if (this.offlineRetry.exhausted) {
      this.setConnectionState('stopped');
    } else {
      this.setConnectionState('offline');
      if (!this.offlineRetry.pending)
        this.offlineRetry.schedule(() => {
          // Hidden tabs wait; becoming visible starts the due cycle.
          if (isPageVisible()) this.resetAndReconnect();
          else this.resumeOnVisible = true;
        });
    }
    this.emit('reconnect-failed');
  }

  /** Restart the automatic backoff; never leaves `blocked` or `stopped`. */
  public resetAndReconnect() {
    if (this.destroyed || this.connected || this.autoRetryHalted()) return;
    this.resumeOnVisible = false;
    this.reconnectRetry.reset();
    this.offlineRetry.cancel();
    if (this.connectionState === 'offline')
      this.setConnectionState('reconnecting');
    this.disconnect();
    this.connect();
  }

  /**
   * A user-initiated retry: the only way out of `blocked` (with a solved
   * Turnstile token) and `stopped`, and an immediate attempt from `offline`.
   */
  public retryConnection(turnstileToken?: string) {
    // `connecting`: a join is already in flight, e.g. the widget refreshed
    // its token meanwhile; a second join would drop the first one's token.
    if (
      this.destroyed ||
      this.connected ||
      this.connectionState === 'connecting'
    )
      return;
    const blocked = this.connectionState === 'blocked';
    // Without a token the abuse guard refuses again and lowers the score.
    if (blocked && !turnstileToken) return;
    this.setConnectionState('connecting');
    this.resumeOnVisible = false;
    this.reconnectRetry.reset();
    this.offlineRetry.reset();
    if (blocked && this.channel) {
      this.channel.resume({ turnstileToken });
      return;
    }
    this.disconnect();
    this.connect();
  }

  public onDisconnect() {
    this.connectionGeneration++;
    this.hydrationRetry.cancel();
    if (
      this.connectionState === 'connected' ||
      this.connectionState === 'connecting'
    )
      this.setConnectionState('reconnecting');

    this.synced = false;
    this.isOnline(false);
    if (this.isOnline()) {
      this.emit('status', [{ status: 'disconnected' }]);
    }

    const states = Array.from(this.awareness.getStates().keys()).filter(
      (client) => client !== this.doc.clientID
    );
    awarenessProtocol.removeAwarenessStates(this.awareness, states, this);

    // Auto-reconnect if not destroyed
    if (!this.destroyed) {
      this.scheduleReconnect();
    }
  }

  public onMessage(message: Uint8Array, _origin: any) {
    if (!this.isOnline()) return;
    try {
      this.applyUpdate(message, this);
    } catch (err) {
      this.logger(err);
    }
  }

  public onAwareness(message: Uint8Array) {
    awarenessProtocol.applyAwarenessUpdate(this.awareness, message, this);
  }

  public onAuth(message: Uint8Array) {
    this.logger(`received ${message.byteLength} bytes from peer: ${message}`);

    if (!message) {
      this.logger(`Permission denied to channel`);
    }
  }

  public destroy() {
    if (this.destroyed) return;
    this.logger('destroying');
    const pendingSave = this.flushSave();
    this.destroyed = true;

    this.hydrationRetry.cancel();
    this.reconnectRetry.cancel();
    this.offlineRetry.cancel();

    if (this.resyncInterval) {
      clearInterval(this.resyncInterval);
    }

    if (this.awarenessDebounceTimeout) {
      clearTimeout(this.awarenessDebounceTimeout);
    }

    if (this.broadcastDebounceTimeout) {
      clearTimeout(this.broadcastDebounceTimeout);
    }
    this.pendingBroadcastUpdate = undefined;

    this.stopVisibilityWatch?.();
    this.stopVisibilityWatch = undefined;

    if (typeof window !== 'undefined') {
      window.removeEventListener(
        'beforeunload',
        this.boundRemoveSelfFromAwarenessOnUnload
      );
    } else if (typeof process !== 'undefined') {
      process.off('exit', this.processExitHandler);
    }

    this.awareness.off('update', this.boundAwarenessUpdate);
    this.doc.off('update', this.boundDocumentUpdate);

    if (this.channel) this.disconnect();
    if (this.config.ownsDocument) {
      this.awareness.destroy();
      void pendingSave.finally(() => this.doc.destroy());
    }
  }
}
