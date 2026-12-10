import {
  describeRealtimeJoinFailure,
  isRealtimeChallengeError,
  type RealtimeJoinFailure,
} from '@tuturuuu/internal-api/realtime';
import { DocumentHydrationTimeoutError } from './collaboration-document-hydration';

/**
 * Live-sync transport state, finer than `connected`:
 * - `connecting`: first join in progress.
 * - `reconnecting`: a transient failure; backoff retries are running.
 * - `offline`: the backoff budget is spent; a slow retry cycle follows, up
 *   to `MAX_OFFLINE_CYCLES` times.
 * - `blocked`: the join was refused by the abuse guard's verification step
 *   (`ABUSE_CHALLENGE_REQUIRED`). Retrying without a solved Turnstile token
 *   cannot succeed, so nothing retries until `retryConnection(token)`.
 * - `stopped`: the join was refused for this session or topic (401, or a 403
 *   other than the challenge), the challenge could not be settled
 *   (`challenge_unresolved`: the page needs a reload), or every offline
 *   cycle failed. Nothing retries until `retryConnection()`.
 */
export type SupabaseProviderConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'blocked'
  | 'stopped';

/**
 * A failure that retrying the same request cannot fix: a 401, a 403 without
 * access, or a step-up challenge the probe could not settle.
 */
export function isTerminalJoinFailure(failure: CollaborationFailure) {
  return (
    failure.kind === 'auth' ||
    failure.kind === 'forbidden' ||
    failure.kind === 'challenge_unresolved'
  );
}

/** Wait before each slow cycle once the backoff budget is spent. */
export const OFFLINE_RETRY_DELAY_MS = 60_000;
/** Slow cycles before live sync stops and waits for a manual retry. */
export const MAX_OFFLINE_CYCLES = 3;

/**
 * A typed reason for the latest live-sync failure: a realtime join failure,
 * or the durable description read (`hydration`) that must also succeed
 * before the editor is live.
 */
export type CollaborationFailure = Omit<RealtimeJoinFailure, 'kind'> & {
  kind: RealtimeJoinFailure['kind'] | 'hydration' | 'hydration_timeout';
};

export function describeHydrationFailure(error: unknown): CollaborationFailure {
  if (error instanceof DocumentHydrationTimeoutError)
    return { kind: 'hydration_timeout', message: error.message };
  const { status, code, message } = (
    error && typeof error === 'object' ? error : {}
  ) as { status?: unknown; code?: unknown; message?: unknown };
  return {
    kind: 'hydration',
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof code === 'string' ? { code } : {}),
    message: typeof message === 'string' ? message : String(error),
  };
}

/** Bounded retry for the description read after the channel is up. */
export const MAX_HYDRATION_ATTEMPTS = 8;

/** One log line per failure: typed reason, never a token. */
export function warnCollaborationFailure(
  label: 'join failed' | 'document load failed',
  channel: string,
  failure: CollaborationFailure,
  attempt: number
) {
  console.warn(`[realtime] ${label}`, {
    channel,
    kind: failure.kind,
    status: failure.status,
    code: failure.code,
    attempt,
  });
}

export interface ChannelStatusHost {
  channel: string;
  attempt: number;
  logger: (...args: unknown[]) => void;
  onJoinFailure: (failure: CollaborationFailure) => void;
  onBlocked: () => void;
  onStopped: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onError: (error: {
    message: string;
    channelError: unknown;
    channel: string;
    status: string;
  }) => void;
}

/** Maps a realtime channel status to provider events. */
export function handleChannelStatus(
  host: ChannelStatusHost,
  status: string,
  err?: Error
) {
  if (status === 'CHANNEL_ERROR') {
    // Every failure gets a typed, logged reason (status, code,
    // challenge vs auth vs server) so a stuck client is diagnosable.
    const failure = describeRealtimeJoinFailure(err);
    warnCollaborationFailure(
      'join failed',
      host.channel,
      failure,
      host.attempt
    );
    host.onJoinFailure(failure);
    if (isTerminalJoinFailure(failure)) host.onStopped();
  }

  if (status === 'SUBSCRIBED') host.onConnect();

  if (status === 'CHANNEL_ERROR' && isRealtimeChallengeError(err)) {
    // The abuse guard wants a verification step before this session may
    // join. Retrying would only repeat the refusal; the channel has stopped,
    // so keep it and wait for retryConnection().
    host.logger('join refused: verification required');
    host.onBlocked();
    host.onError({
      message: err?.message ?? 'Verification required',
      channelError: err,
      channel: host.channel,
      status: 'CHALLENGE_REQUIRED',
    });
    host.onDisconnect();
    return;
  }

  if (status === 'CHANNEL_ERROR') {
    host.logger('CHANNEL_ERROR', err);
    host.onError({
      message: err?.message ?? 'Channel error',
      channelError: err,
      channel: host.channel,
      status,
    });
    host.onDisconnect();
  }

  if (status === 'TIMED_OUT') host.onDisconnect();

  if (status === 'CLOSED') host.onDisconnect();
}

/**
 * One exponential backoff timer (1 s doubling to 30 s by default). An attempt
 * counts when its timer fires, so a cancelled timer does not use the budget.
 */
export class RetryTimer {
  attempts = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly limit: number,
    private readonly baseMs = 1000,
    private readonly maxMs = 30_000
  ) {}

  get pending() {
    return this.timer !== undefined;
  }

  get exhausted() {
    return this.attempts >= this.limit;
  }

  /**
   * Runs `fn` after the next backoff delay plus jitter, or at once when
   * `jitterMs` is null; returns the delay. Either way it uses one attempt.
   */
  schedule(fn: () => void, jitterMs: number | null = 0) {
    const delay =
      jitterMs === null
        ? 0
        : Math.min(this.baseMs * 2 ** this.attempts, this.maxMs) + jitterMs;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.attempts++;
      fn();
    }, delay);
    return delay;
  }

  cancel() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  reset() {
    this.cancel();
    this.attempts = 0;
  }
}

/** Calls `onChange(visible)` on page visibility changes; returns a stop. */
export function watchPageVisibility(onChange: (visible: boolean) => void) {
  if (typeof document === 'undefined') return undefined;
  const handler = () => onChange(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}

/**
 * A DOM reconciliation error from a Yjs update after an idle reconnect. It is
 * harmless: log it and let the caller report it instead of throwing.
 */
export function isDomReconciliationError(
  error: unknown,
  logger: (...args: unknown[]) => void
) {
  if (
    !(error instanceof DOMException) ||
    error.name !== 'NotFoundError' ||
    !error.message.includes('removeChild')
  )
    return false;
  logger(
    'DOM reconciliation error during Yjs update - this can happen after AFK reconnection'
  );
  console.warn(
    '[Cloudflare collaboration] DOM reconciliation error during Yjs sync. ' +
      'This is usually harmless and occurs when the editor reconnects after being idle.'
  );
  return true;
}
