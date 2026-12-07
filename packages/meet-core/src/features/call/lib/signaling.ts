import type {
  MeetRealtimeClientMessage,
  MeetRealtimeServerMessage,
} from '@tuturuuu/realtime/meet';
import {
  computeBackoffMs,
  isTerminalCloseCode,
  shouldReconnect,
} from './reconnect';

type PendingRequest = {
  reject: (error: Error) => void;
  resolve: (result: unknown) => void;
};

export interface MeetSignalingOptions {
  onMessage: (message: MeetRealtimeServerMessage) => void;
  /** Fired after a dropped socket is re-established, never on first connect. */
  onReconnected?: () => void;
  onStatusChange?: (status: MeetSignalingStatus) => void;
  /**
   * Resolved per attempt rather than passed once, so a reconnect can fetch a
   * fresh join token. Tokens are short-lived and calls are not.
   */
  resolveUrl: (signal?: AbortSignal) => Promise<string> | string;
}

/**
 * - `connecting`: first connection, before the room has ever been reached.
 * - `open`: the socket is live.
 * - `reconnecting`: a live connection dropped and automatic recovery is in
 *   progress. Expected during deploys; not an error.
 * - `closed`: the server ended the connection with a terminal close code.
 * - `error`: automatic recovery is exhausted; only a manual retry can help.
 */
export type MeetSignalingStatus =
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'closed'
  | 'error';

/**
 * Whether automatic recovery is still running, or no further automatic
 * attempt will be made (budget exhausted or a terminal close).
 */
export type MeetSignalingRecovery = 'reconnecting' | 'exhausted';

export function getSignalingRecovery(
  status: MeetSignalingStatus
): MeetSignalingRecovery | null {
  if (status === 'reconnecting') return 'reconnecting';
  if (status === 'closed' || status === 'error') return 'exhausted';
  return null;
}

/**
 * Distributive so each variant of the discriminated union keeps its own fields;
 * a plain `Omit<Union, 'requestId'>` collapses them into their intersection.
 */
type WithoutRequestId<T> = T extends unknown ? Omit<T, 'requestId'> : never;

export type MeetRequestMessage = WithoutRequestId<MeetRealtimeClientMessage>;

const REQUEST_TIMEOUT_MS = 15_000;
const READINESS_TIMEOUT_MS = 10_000;
const STABLE_CONNECTION_MS = 30_000;
const PENDING_RECONNECT_INTERVAL_MS = 60_000;

/**
 * Typed WebSocket wrapper for the meet realtime protocol.
 *
 * Every Cloudflare SFU call is request/response but the transport is a single
 * multiplexed socket, so each request carries a `requestId` the server echoes
 * back on `sfu.response`. Without that correlation two concurrent
 * renegotiations would resolve into each other.
 */
export class MeetSignaling {
  private readonly options: MeetSignalingOptions;
  private readonly pending = new Map<string, PendingRequest>();
  private nextRequestId = 0;
  private pendingTitle: string | null = null;
  private titleInFlight = false;
  private titleRetry: ReturnType<typeof setTimeout> | null = null;
  private socket: WebSocket | null = null;
  private closedByUs = false;
  private selfUserId: string | null = null;
  private attempt = 0;
  private hasConnected = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readinessTimer: ReturnType<typeof setTimeout> | null = null;
  private connectionAttempt: AbortController | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private waitingForAdmission = false;
  private lastAdmissionReconnectAt: number | null = null;
  private lastPing = 0;
  private pingPending = false;
  private socketWatch: ReturnType<typeof setInterval> | null = null;
  /** Features the current socket's room advertised; empty until it says. */
  private features: readonly string[] = [];

  constructor(options: MeetSignalingOptions) {
    this.options = options;
  }

  connect() {
    if (this.connectionAttempt || this.socket || this.retryTimer) return;
    this.closedByUs = false;
    if (this.waitingForAdmission)
      this.lastAdmissionReconnectAt = performance.now();
    const attempt = new AbortController();
    this.connectionAttempt = attempt;
    this.options.onStatusChange?.(this.recoveringStatus());
    this.readinessTimer = setTimeout(() => {
      if (this.connectionAttempt !== attempt || this.closedByUs) return;
      const socket = this.socket;
      this.clearReadiness();
      this.clearSocketWatch();
      this.socket = null;
      socket?.close();
      this.failAllPending(new Error('signaling_timeout'));
      this.scheduleReconnect();
    }, READINESS_TIMEOUT_MS);

    void (async () => {
      let url: string;
      try {
        url = await this.options.resolveUrl(attempt.signal);
      } catch {
        if (this.connectionAttempt !== attempt || this.closedByUs) return;
        this.clearReadiness();
        this.scheduleReconnect();
        return;
      }
      if (this.connectionAttempt !== attempt || this.closedByUs) return;

      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch {
        this.clearReadiness();
        this.scheduleReconnect();
        return;
      }
      this.socket = socket;
      this.features = [];
      this.watchClosingSocket(socket);

      socket.addEventListener('open', () => {
        if (this.socket !== socket || this.closedByUs) return;
        const reconnected = this.hasConnected;
        this.hasConnected = true;
        this.lastPing = performance.now();
        this.pingPending = false;
        this.options.onStatusChange?.('open');
        if (reconnected) this.options.onReconnected?.();
        this.flushTitle();
      });
      socket.addEventListener('error', () => {
        // The close event that follows decides between recovery and a
        // terminal state; reporting an error here would flash one mid-retry.
        if (this.socket === socket && !this.closedByUs) {
          this.clearStability();
          this.options.onStatusChange?.(this.recoveringStatus());
        }
      });
      socket.addEventListener('close', (event) => {
        this.finishSocket(socket, (event as CloseEvent).code);
      });
      socket.addEventListener('message', (event) => {
        if (this.socket === socket && !this.closedByUs)
          this.handleMessage(String(event.data));
      });
    })();
  }

  /** Automatic recovery reads as a calm reconnect once the room was reached. */
  private recoveringStatus(): MeetSignalingStatus {
    return this.hasConnected ? 'reconnecting' : 'connecting';
  }

  private clearReadiness() {
    if (this.readinessTimer) clearTimeout(this.readinessTimer);
    this.readinessTimer = null;
    this.connectionAttempt?.abort();
    this.connectionAttempt = null;
  }

  private clearStability() {
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }

  private clearSocketWatch() {
    this.clearStability();
    if (this.socketWatch) clearInterval(this.socketWatch);
    this.socketWatch = null;
  }

  private finishSocket(socket: WebSocket, code?: number) {
    if (this.socket !== socket) return;
    this.clearReadiness();
    this.clearSocketWatch();
    this.socket = null;
    this.failAllPending(new Error('signaling_closed'));
    if (this.closedByUs) return;
    this.scheduleReconnect(code);
  }

  private watchClosingSocket(socket: WebSocket) {
    this.clearSocketWatch();
    let closingSince: number | null = null;
    const connectingSince = performance.now();
    this.socketWatch = setInterval(() => {
      if (this.closedByUs || this.socket !== socket) return;
      if (
        socket.readyState === 0 &&
        performance.now() - connectingSince >= 10_000
      ) {
        this.finishSocket(socket);
        socket.close();
        return;
      }
      if (
        socket.readyState === WebSocket.OPEN &&
        performance.now() - this.lastPing >= 60_000
      ) {
        if (this.pingPending) {
          socket.close(4000, 'keepalive_timeout');
          this.finishSocket(socket);
          return;
        }
        this.pingPending = true;
        this.lastPing = performance.now();
        socket.send('meet:ping');
      }
      // Chrome may remain CLOSING for a minute before delivering a close event.
      if (socket.readyState === 2) {
        closingSince ??= performance.now();
        if (performance.now() - closingSince >= 5000) this.finishSocket(socket);
      } else if (socket.readyState === 3) {
        this.finishSocket(socket);
      } else {
        closingSince = null;
      }
    }, 1000);
  }

  private scheduleReconnect(closeCode?: number) {
    if (this.closedByUs) return;
    if (!shouldReconnect(this.attempt, closeCode)) {
      this.options.onStatusChange?.(
        isTerminalCloseCode(closeCode) ? 'closed' : 'error'
      );
      return;
    }
    this.options.onStatusChange?.(this.recoveringStatus());

    // The server re-announces pending admission on every connection. Bound
    // repeated notifications after allowing the first recovery with normal backoff.
    const admissionDelay =
      this.waitingForAdmission && this.lastAdmissionReconnectAt !== null
        ? Math.max(
            0,
            PENDING_RECONNECT_INTERVAL_MS -
              (performance.now() - this.lastAdmissionReconnectAt)
          )
        : 0;
    const delay = Math.max(computeBackoffMs(this.attempt), admissionDelay);
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closedByUs) this.connect();
    }, delay);
  }

  private handleMessage(raw: string) {
    if (raw === 'meet:pong') {
      this.pingPending = false;
      return;
    }
    let message: MeetRealtimeServerMessage;
    try {
      message = JSON.parse(raw) as MeetRealtimeServerMessage;
    } catch {
      return;
    }

    if (
      (message.type === 'room.ended' ||
        message.type === 'room.title.changed' ||
        message.type === 'recording.state' ||
        message.type === 'navigation' ||
        message.type === 'participant.roomAdmin' ||
        message.type === 'room.activities' ||
        message.type === 'chat.cleared') &&
      message.requestId
    ) {
      this.pending.get(message.requestId)?.resolve(undefined);
      this.pending.delete(message.requestId);
    }
    if (message.type === 'participant.renamed' && message.requestId) {
      this.pending
        .get(message.requestId)
        ?.resolve({ displayName: message.displayName });
      this.pending.delete(message.requestId);
    }
    if (message.type === 'chat.message' && message.requestId) {
      this.pending.get(message.requestId)?.resolve({ id: message.id });
      this.pending.delete(message.requestId);
    }
    if (message.type === 'sfu.response' && message.requestId) {
      this.pending.get(message.requestId)?.resolve(message.result);
      this.pending.delete(message.requestId);
    }
    if (message.type === 'room.settings' && message.requestId) {
      this.pending.get(message.requestId)?.resolve(message.settings);
      this.pending.delete(message.requestId);
    }
    if (message.type === 'media.quality.summary' && message.requestId) {
      this.pending.get(message.requestId)?.resolve(message.summary);
      this.pending.delete(message.requestId);
    }
    if (message.type === 'sameRoomAudio.state' && message.requestId) {
      this.pending.get(message.requestId)?.resolve(message.groups);
      this.pending.delete(message.requestId);
    }
    if (
      message.type === 'sameRoomAudio.telemetry.summary' &&
      message.requestId
    ) {
      this.pending.get(message.requestId)?.resolve(message.summary);
      this.pending.delete(message.requestId);
    }

    if (message.type === 'error' && message.requestId) {
      this.pending.get(message.requestId)?.reject(new Error(message.error));
      this.pending.delete(message.requestId);
    }

    if (message.type === 'ready') {
      this.clearReadiness();
      if (!this.stableTimer) {
        const socket = this.socket;
        const readyAt = performance.now();
        const resetWhenStable = () => {
          this.stableTimer = null;
          if (
            this.socket !== socket ||
            socket?.readyState !== WebSocket.OPEN ||
            this.closedByUs
          )
            return;
          const remaining =
            STABLE_CONNECTION_MS - (performance.now() - readyAt);
          if (remaining > 0) {
            this.stableTimer = setTimeout(resetWhenStable, remaining);
            return;
          }
          this.attempt = 0;
          this.lastAdmissionReconnectAt = null;
        };
        this.stableTimer = setTimeout(resetWhenStable, STABLE_CONNECTION_MS);
      }
      this.waitingForAdmission = message.admission === 'waiting';
      this.selfUserId = message.userId;
    }
    if (message.type === 'admission.result' && message.admitted)
      this.waitingForAdmission = false;
    // The server sends these decisions before its 4403 close. Preserve them
    // immediately: Chrome may withhold the close event past our recovery grace.
    const terminal =
      message.type === 'room.ended' ||
      (message.type === 'admission.result' && !message.admitted) ||
      (message.type === 'participant.removed' &&
        message.userId === this.selfUserId);
    if (terminal) this.close();
    if (message.type === 'room.settings')
      this.features = message.features ?? [];
    this.options.onMessage(message);
  }

  private failAllPending(error: Error) {
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }

  get isClosed() {
    return this.closedByUs;
  }

  get isOpen() {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  /**
   * Whether the room on the open socket advertised `feature`. A reconnect can
   * reach an older room, so this resets with every new socket.
   */
  supports(feature: string) {
    return this.isOpen && this.features.includes(feature);
  }

  /**
   * Folds a message into room state as if the server sent it, for an
   * optimistic change the server confirms or the caller rolls back.
   */
  applyLocal(message: MeetRealtimeServerMessage) {
    if (!this.closedByUs) this.options.onMessage(message);
  }

  /** Fire-and-forget for messages the server does not acknowledge. */
  send(message: MeetRealtimeClientMessage) {
    if (!this.isOpen) return;
    this.socket?.send(JSON.stringify(message));
  }

  /** Sends a message and resolves with the matching `sfu.response` result. */
  request<T = unknown>(
    message: MeetRequestMessage,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<T> {
    if (!this.isOpen) {
      return Promise.reject(new Error('signaling_closed'));
    }

    this.nextRequestId += 1;
    const requestId = `req-${this.nextRequestId}`;

    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        // Marked so callers can tell their own request timing out from the
        // connection failing every pending request.
        reject(
          Object.assign(new Error('signaling_timeout'), {
            requestTimedOut: true,
          })
        );
      }, timeoutMs);

      this.pending.set(requestId, {
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
        resolve: (result) => {
          clearTimeout(timeout);
          resolve(result as T);
        },
      });

      this.socket?.send(
        JSON.stringify({ ...message, requestId } as MeetRealtimeClientMessage)
      );
    });
  }

  /** Keep the latest persisted title until the room acknowledges it, including reconnects. */
  announceTitle(title: string) {
    if (this.closedByUs) return;
    this.pendingTitle = title;
    this.flushTitle();
  }

  private flushTitle() {
    if (
      !this.isOpen ||
      this.pendingTitle === null ||
      this.titleInFlight ||
      this.closedByUs
    )
      return;
    const title = this.pendingTitle;
    this.titleInFlight = true;
    void this.request({ type: 'room.title.update', title })
      .then(
        () => {
          if (this.pendingTitle === title) this.pendingTitle = null;
        },
        (error: unknown) => {
          const retryable =
            error instanceof Error &&
            (error.message === 'signaling_closed' ||
              error.message === 'signaling_timeout');
          if (!retryable && this.pendingTitle === title)
            this.pendingTitle = null;
        }
      )
      .finally(() => {
        this.titleInFlight = false;
        if (this.pendingTitle !== null && !this.closedByUs) {
          if (this.titleRetry) clearTimeout(this.titleRetry);
          this.titleRetry = setTimeout(() => {
            this.titleRetry = null;
            this.flushTitle();
          }, 1000);
        }
      });
  }

  /**
   * Reconnects at once with a freshly resolved URL, e.g. after the session
   * gained verification while waiting, so the room sees the new token.
   */
  renew() {
    if (this.closedByUs) return;
    const socket = this.socket;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.clearReadiness();
    this.clearSocketWatch();
    this.socket = null;
    this.failAllPending(new Error('signaling_closed'));
    socket?.close(1000, 'session_renewed');
    this.lastAdmissionReconnectAt = null;
    this.connect();
  }

  close() {
    this.closedByUs = true;
    this.clearReadiness();
    this.clearSocketWatch();
    this.pendingTitle = null;
    if (this.titleRetry) clearTimeout(this.titleRetry);
    this.titleRetry = null;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.failAllPending(new Error('signaling_closed'));
    this.socket?.close(1000, 'client_left');
    this.socket = null;
  }
}
