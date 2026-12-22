import {
  abandonChallengeProbe,
  CHALLENGE_PROBE_MAX_ATTEMPTS,
  type ChallengeParkedChannel,
  isChallengePending,
  isChallengeProbe,
  parkForChallenge,
  releaseFromChallenge,
  settleChallengeJoin,
  unparkForChallenge,
} from './challenge-gate';
import { parseIssuedTicket } from './issued-ticket';
import {
  type BroadcastMessage,
  CHANNEL_FRAME_BYTES,
  type ChannelOptions,
  type ChannelStatus,
  channelServerFrameSchema,
  type RealtimeJoin,
  type RealtimePresenceState,
} from './schema';

export type BroadcastListener<T> = (message: { payload: T }) => void;
export type PresenceListener<T> = (message: {
  key: string;
  newPresences: T[];
  leftPresences: T[];
}) => void;
type Listener = (message: unknown) => void;

/**
 * True when a join or ticket refresh was refused by the abuse guard's step-up
 * (HTTP 403 with code `ABUSE_CHALLENGE_REQUIRED`). Retrying the same request
 * cannot succeed until the session is verified, so the channel stops instead
 * of looping.
 */
export function isRealtimeChallengeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  return status === 403 && code === 'ABUSE_CHALLENGE_REQUIRED';
}

/**
 * A ticket request (join or renewal) that has not answered by then is aborted
 * and fails as `join_timeout`.
 */
export const REALTIME_JOIN_TIMEOUT_MS = 15_000;
/** Wait before each slow cycle of a channel with `slowRetryCycles`. */
export const REALTIME_SLOW_RETRY_MS = 60_000;

/**
 * Bounded retry for long-lived channels (board, task-user): ten backoff
 * attempts, three slow cycles a minute apart, then `TIMED_OUT`. A 401 or a
 * 403 without access stops at once. The budget refills after each join.
 */
export const BOUNDED_RECONNECT = {
  maxReconnectAttempts: 10,
  slowRetryCycles: 3,
  stopOnAuthRefusal: true,
} as const satisfies ChannelOptions;

/**
 * The code a channel stops with when the step-up challenge could not be
 * settled: the window-end probe gave up without a verdict. Only a page
 * reload (a fresh verification) leaves that state.
 */
export const REALTIME_CHALLENGE_UNRESOLVED_CODE =
  'REALTIME_CHALLENGE_UNRESOLVED';

function unresolvedChallengeError() {
  return Object.assign(
    new Error('Realtime verification could not be confirmed.'),
    { code: REALTIME_CHALLENGE_UNRESOLVED_CODE }
  );
}

/** The refusal a parked join reports without sending a request. */
function pendingChallengeError() {
  return Object.assign(
    new Error('Additional verification is required before retrying.'),
    { status: 403, code: 'ABUSE_CHALLENGE_REQUIRED' }
  );
}

/** Why a realtime join (ticket mint or socket open) failed. */
export type RealtimeJoinFailureKind =
  | 'challenge' // 403 ABUSE_CHALLENGE_REQUIRED: needs Turnstile
  | 'challenge_unresolved' // the challenge probe gave up: reload the page
  | 'auth' // 401: no valid session
  | 'forbidden' // other 403, e.g. no role on the topic
  | 'rate_limited' // 429
  | 'server' // 5xx, e.g. 503 realtime unavailable
  | 'client_error' // other 4xx
  | 'socket_timeout' // ticket minted, WebSocket never opened
  | 'socket_error' // ticket minted, WebSocket failed
  | 'endpoint' // the ticket was malformed or carried an unusable endpoint
  | 'network' // the join request itself failed (offline, DNS, CORS)
  | 'join_timeout' // the ticket request never answered
  | 'unknown';

export interface RealtimeJoinFailure {
  kind: RealtimeJoinFailureKind;
  status?: number;
  code?: string;
  message: string;
}

/**
 * A typed, loggable reason for a join failure, so a client stuck
 * reconnecting can show what it actually received. Never includes tokens.
 */
export function describeRealtimeJoinFailure(
  error: unknown
): RealtimeJoinFailure {
  const { status, code, message } = (
    error && typeof error === 'object' ? error : {}
  ) as { status?: unknown; code?: unknown; message?: unknown };
  const base = {
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof code === 'string' ? { code } : {}),
    message: typeof message === 'string' ? message : String(error),
  };
  if (isRealtimeChallengeError(error)) return { kind: 'challenge', ...base };
  if (code === REALTIME_CHALLENGE_UNRESOLVED_CODE)
    return { kind: 'challenge_unresolved', ...base };
  if (typeof status === 'number') {
    const kind: RealtimeJoinFailureKind =
      status === 401
        ? 'auth'
        : status === 403
          ? 'forbidden'
          : status === 429
            ? 'rate_limited'
            : status >= 500
              ? 'server'
              : status >= 400
                ? 'client_error'
                : 'unknown';
    return { kind, ...base };
  }
  if (base.message === 'Realtime join timed out')
    return { kind: 'join_timeout', ...base };
  if (base.message === 'Realtime connection timed out')
    return { kind: 'socket_timeout', ...base };
  if (base.message === 'Realtime connection failed')
    return { kind: 'socket_error', ...base };
  if (/realtime (endpoint|ticket)/i.test(base.message))
    return { kind: 'endpoint', ...base };
  if (error instanceof TypeError) return { kind: 'network', ...base };
  return { kind: 'unknown', ...base };
}

export class RealtimeChannel implements ChallengeParkedChannel {
  private listeners: { type: string; event: string; callback: Listener }[] = [];
  private socket: WebSocket | null = null;
  private presence: RealtimePresenceState = {};
  private tracked: Record<string, unknown> | null = null;
  private subscribed:
    | ((status: ChannelStatus, error?: Error) => void)
    | undefined;
  private stopped = true;
  private refresh: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private slowCycles = 0;
  private hasSubscribed = false;
  private reconnectExhausted = false;
  /** Stopped on a step-up refusal; only `resume()` leaves this state. */
  private challenged = false;
  private generation = 0;
  /** The ticket request in flight, aborted by its deadline or a teardown. */
  private ticketRequest: AbortController | null = null;
  private ticketDeadline: ReturnType<typeof setTimeout> | null = null;
  private ready: Promise<void> | null = null;
  private endpoint: string | null = null;
  private role: 'editor' | 'viewer' = 'editor';
  state = 'closed';
  /** The code the last connection closed with, set before its status. */
  closeCode: number | null = null;
  constructor(
    readonly topic: string,
    private options: ChannelOptions,
    private join: (
      renewal?: boolean,
      turnstileToken?: string,
      signal?: AbortSignal
    ) => Promise<RealtimeJoin>
  ) {}
  on<T = unknown>(
    type: 'broadcast',
    filter: { event: string },
    callback: BroadcastListener<T>
  ): this;
  on<T = Record<string, unknown>>(
    type: 'presence',
    filter: { event: string },
    callback: PresenceListener<T>
  ): this;
  on(
    type: 'broadcast' | 'presence',
    filter: { event: string },
    callback: BroadcastListener<unknown> | PresenceListener<unknown>
  ) {
    this.listeners.push({
      type,
      event: filter.event,
      callback: callback as Listener,
    });
    return this;
  }
  subscribe(callback?: (status: ChannelStatus, error?: Error) => void) {
    this.subscribed = callback;
    this.stopped = false;
    this.ready ??= this.connect();
    return this;
  }
  private emit(type: string, event: string, message: unknown) {
    for (const listener of this.listeners)
      if (
        listener.type === type &&
        (listener.event === event || listener.event === '*')
      )
        listener.callback(message);
  }
  /**
   * Re-join a channel that stopped on a step-up refusal, once, optionally
   * carrying a solved Turnstile token. Nothing else leaves that state, and a
   * channel that was unsubscribed or never refused stays as it is.
   */
  resume({ turnstileToken }: { turnstileToken?: string } = {}) {
    if (!this.challenged) return this;
    if (this.state === 'joined' || this.state === 'joining') return this;
    this.challenged = false;
    unparkForChallenge(this);
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.stopped = false;
    this.reconnectExhausted = false;
    this.attempts = 0;
    this.ready = this.connect(turnstileToken);
    return this;
  }
  /** Another channel passed the session's challenge: re-join without one. */
  resumeAfterChallenge() {
    this.resume();
  }
  /**
   * The challenge probe gave up without a verdict: stop for good and report
   * `challenge_unresolved`, so the caller offers a reload instead of waiting
   * on the gate. `unsubscribe()` resets it.
   */
  stopAfterUnresolvedChallenge() {
    if (this.stopped) return;
    this.challenged = false;
    this.reconnectExhausted = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.state = 'closed';
    this.ready = null;
    this.subscribed?.('CHANNEL_ERROR', unresolvedChallengeError());
    this.subscribed?.('TIMED_OUT');
  }
  /** Stop on a step-up refusal and wait for `resume()`. */
  private stopOnChallenge() {
    this.challenged = true;
    this.reconnectExhausted = true;
    parkForChallenge(this);
  }
  private async connect(turnstileToken?: string) {
    const generation = ++this.generation;
    if (!turnstileToken && isChallengePending(this)) {
      // Another join was just refused by the step-up check; this one would be
      // too, and each refusal lowers the session's abuse score. Park instead.
      this.stopOnChallenge();
      this.state = 'closed';
      this.ready = null;
      this.subscribed?.('CHANNEL_ERROR', pendingChallengeError());
      return;
    }
    this.state = 'joining';
    try {
      // A ticket request that never answers must not leave the channel
      // joining forever: abort it and let the retry policy decide.
      const signal = this.startTicketRequest(() => {
        if (generation !== this.generation || this.stopped) return;
        this.generation++;
        this.failJoin(new Error('Realtime join timed out'));
      });
      let ticket: RealtimeJoin;
      try {
        ticket = await this.join(false, turnstileToken, signal);
      } finally {
        this.endTicketRequest(signal);
      }
      if (this.stopped || generation !== this.generation) return;
      // A malformed response proves nothing: it fails here, before it can
      // settle the challenge.
      const { url, token, role } = parseIssuedTicket(ticket);
      // An issued ticket proves the session passed the step-up check: with a
      // solved token, or as the window-end probe, wake every parked channel
      // even if this socket then fails.
      settleChallengeJoin(this, !!turnstileToken);
      this.role = role;
      this.endpoint = url.toString();
      url.searchParams.set('token', token);
      url.searchParams.set(
        'self',
        String(this.options.config?.broadcast?.self === true)
      );
      const socket = new WebSocket(url);
      const old = this.socket;
      this.socket = socket;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Realtime connection timed out')),
          10000
        );
        socket.addEventListener(
          'open',
          () => {
            clearTimeout(timeout);
            resolve();
          },
          { once: true }
        );
        socket.addEventListener(
          'error',
          () => {
            clearTimeout(timeout);
            reject(new Error('Realtime connection failed'));
          },
          { once: true }
        );
        socket.addEventListener('message', (event) => {
          if (
            this.stopped ||
            generation !== this.generation ||
            typeof event.data !== 'string' ||
            new TextEncoder().encode(event.data).length > CHANNEL_FRAME_BYTES
          )
            return;
          try {
            const message = channelServerFrameSchema.parse(
              JSON.parse(event.data)
            );
            if (message.type === 'broadcast')
              this.emit('broadcast', message.event, {
                payload: message.payload,
              });
            else if (message.type === 'presence') {
              const previous = this.presence;
              this.presence = message.state;
              for (const key of Object.keys(this.presence))
                if (!previous[key])
                  this.emit('presence', 'join', {
                    key,
                    newPresences: this.presence[key],
                  });
              for (const key of Object.keys(previous))
                if (!this.presence[key])
                  this.emit('presence', 'leave', {
                    key,
                    leftPresences: previous[key],
                  });
              this.emit('presence', 'sync', {});
            }
          } catch {
            socket.close(1008, 'Invalid realtime frame');
          }
        });
        socket.addEventListener('close', (event) => {
          clearTimeout(timeout);
          resolve();
          if (this.stopped || generation !== this.generation) return;
          this.state = 'closed';
          this.closeCode = event.code;
          const terminal = this.options.terminalCloseCodes?.includes(
            event.code
          );
          this.subscribed?.(terminal ? 'TIMED_OUT' : 'CLOSED');
          if (this.refresh) clearTimeout(this.refresh);
          this.ready = null;
          if (!terminal) this.scheduleReconnect();
        });
      });
      if (this.stopped || generation !== this.generation) {
        socket.close();
        return;
      }
      if (socket.readyState !== WebSocket.OPEN) return;
      old?.close();
      this.state = 'joined';
      this.hasSubscribed = true;
      if (
        this.options.maxReconnectAttempts === undefined ||
        this.options.slowRetryCycles !== undefined
      )
        this.attempts = this.slowCycles = 0;
      if (this.tracked)
        socket.send(JSON.stringify({ type: 'track', payload: this.tracked }));
      this.subscribed?.('SUBSCRIBED');
      if (this.refresh) clearTimeout(this.refresh);
      this.refresh = setTimeout(() => {
        void this.refreshTicket();
      }, 45000);
    } catch (error) {
      if (this.stopped || generation !== this.generation) return;
      this.failJoin(error);
    }
  }
  /**
   * Starts one ticket request (join or renewal) with a deadline: when it has
   * not answered by `REALTIME_JOIN_TIMEOUT_MS` it is aborted and `onTimeout`
   * runs. A newer request or a teardown aborts it too.
   */
  private startTicketRequest(onTimeout: () => void) {
    this.cancelTicketRequest();
    const controller = new AbortController();
    this.ticketRequest = controller;
    this.ticketDeadline = setTimeout(() => {
      this.cancelTicketRequest();
      onTimeout();
    }, REALTIME_JOIN_TIMEOUT_MS);
    return controller.signal;
  }
  /** The request answered: drop its deadline. */
  private endTicketRequest(signal: AbortSignal) {
    if (this.ticketRequest?.signal !== signal) return;
    if (this.ticketDeadline) clearTimeout(this.ticketDeadline);
    this.ticketRequest = this.ticketDeadline = null;
  }
  private cancelTicketRequest() {
    if (this.ticketDeadline) clearTimeout(this.ticketDeadline);
    this.ticketRequest?.abort();
    this.ticketRequest = this.ticketDeadline = null;
  }
  /** A 401, or a 403 without access, that this channel treats as final. */
  private stopsOnAuthRefusal(error: unknown) {
    const { kind } = describeRealtimeJoinFailure(error);
    return (
      !!this.options.stopOnAuthRefusal &&
      (kind === 'auth' || kind === 'forbidden')
    );
  }
  private failJoin(error: unknown) {
    // A step-up refusal is not transient: stop before closing so nothing
    // reschedules, and let the caller show the blocked state.
    const blocked = isRealtimeChallengeError(error);
    if (blocked) this.stopOnChallenge();
    if (this.stopsOnAuthRefusal(error)) this.reconnectExhausted = true;
    this.socket?.close();
    this.state = 'closed';
    this.ready = null;
    this.subscribed?.(
      'CHANNEL_ERROR',
      error instanceof Error ? error : new Error('Realtime unavailable')
    );
    if (!blocked) this.scheduleReconnect();
  }
  private async refreshTicket() {
    const generation = this.generation;
    let timedOut = false;
    const signal = this.startTicketRequest(() => {
      timedOut = true;
      this.failRenewal(generation, new Error('Realtime join timed out'));
    });
    try {
      let ticket: RealtimeJoin;
      try {
        ticket = await this.join(true, undefined, signal);
      } finally {
        this.endTicketRequest(signal);
      }
      if (
        this.stopped ||
        generation !== this.generation ||
        this.socket?.readyState !== WebSocket.OPEN
      )
        return;
      const { url, token, role } = parseIssuedTicket(ticket);
      if (url.toString() !== this.endpoint)
        throw new Error('Realtime endpoint changed');
      this.socket.send(JSON.stringify({ type: 'authenticate', token }));
      this.role = role;
      this.refresh = setTimeout(() => {
        void this.refreshTicket();
      }, 45000);
    } catch (error) {
      if (!timedOut) this.failRenewal(generation, error);
    }
  }
  private failRenewal(generation: number, error: unknown) {
    if (this.stopped || generation !== this.generation) return;
    if (isRealtimeChallengeError(error)) this.stopOnChallenge();
    // A known authorization refusal is final here too: the socket's close
    // must not schedule another join.
    else if (this.stopsOnAuthRefusal(error)) this.reconnectExhausted = true;
    this.subscribed?.(
      'CHANNEL_ERROR',
      error instanceof Error ? error : new Error('Realtime unavailable')
    );
    this.socket?.close();
  }
  private scheduleReconnect() {
    if (this.stopped || this.retry) return;
    if (this.reconnectExhausted) {
      // A probe that stops retrying leaves its verdict open.
      abandonChallengeProbe(this);
      return;
    }
    // The window-end probe holds every parked channel, so it retries on the
    // gate's own short budget whatever this channel's policy is.
    const probing = isChallengeProbe(this);
    const limit = probing
      ? CHALLENGE_PROBE_MAX_ATTEMPTS
      : this.hasSubscribed
        ? this.options.maxReconnectAttempts
        : (this.options.maxInitialReconnectAttempts ??
          this.options.maxReconnectAttempts);
    if (this.attempts >= (limit ?? Infinity)) {
      if (probing) {
        abandonChallengeProbe(this);
        this.stopAfterUnresolvedChallenge();
        return;
      }
      if (this.slowCycles < (this.options.slowRetryCycles ?? 0)) {
        this.slowCycles++;
        this.retry = setTimeout(() => {
          this.retry = null;
          this.attempts = 0;
          this.ready = this.connect();
        }, REALTIME_SLOW_RETRY_MS);
        return;
      }
      this.reconnectExhausted = true;
      this.subscribed?.('TIMED_OUT');
      return;
    }
    this.retry = setTimeout(
      () => {
        this.retry = null;
        this.ready = this.connect();
      },
      Math.min(30000, 500 * 2 ** this.attempts++)
    );
  }
  async send(message: BroadcastMessage) {
    if (this.stopped) this.subscribe();
    await this.ready;
    if (this.role === 'viewer' && message.event !== 'awareness')
      return 'ok' as const;
    const encoded = JSON.stringify(message);
    if (new TextEncoder().encode(encoded).length > CHANNEL_FRAME_BYTES)
      throw new Error('Realtime frame exceeds limit');
    if (this.socket?.readyState !== WebSocket.OPEN)
      throw new Error('Realtime channel disconnected');
    this.socket.send(encoded);
    return 'ok' as const;
  }
  async track(payload: Record<string, unknown>) {
    if (new TextEncoder().encode(JSON.stringify(payload)).length > 16384)
      throw new Error('Presence exceeds limit');
    this.tracked = payload;
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify({ type: 'track', payload }));
    return 'ok' as const;
  }
  async untrack() {
    this.tracked = null;
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify({ type: 'untrack' }));
    return 'ok' as const;
  }
  presenceState<T = Record<string, unknown>>(): RealtimePresenceState<T> {
    return this.presence as RealtimePresenceState<T>;
  }
  async unsubscribe() {
    this.stopped = true;
    if (this.options.maxInitialReconnectAttempts !== undefined) {
      this.attempts = 0;
      this.hasSubscribed = false;
    }
    this.reconnectExhausted = false;
    this.challenged = false;
    releaseFromChallenge(this);
    this.generation++;
    this.cancelTicketRequest();
    if (this.refresh) clearTimeout(this.refresh);
    if (this.retry) clearTimeout(this.retry);
    this.refresh = this.retry = null;
    this.ready = null;
    this.socket?.close();
    this.socket = null;
    this.presence = {};
    this.state = 'closed';
    return 'ok' as const;
  }
}
