import {
  MAX_OFFLINE_CYCLES,
  OFFLINE_RETRY_DELAY_MS,
  RetryTimer,
  type SupabaseProviderConnectionState,
  watchPageVisibility,
} from './supabase-provider-connection';
import { isPageVisible } from './use-page-visibility';

/** What the reconnect policy needs from its provider. */
export interface ProviderReconnectHost {
  isDestroyed(): boolean;
  isConnected(): boolean;
  getState(): SupabaseProviderConnectionState;
  setState(state: SupabaseProviderConnectionState): void;
  /** Drops the current channel and joins on a new one. */
  rejoin(): void;
  /** Re-joins the blocked channel with a solved token; false without one. */
  resumeBlocked(turnstileToken: string): boolean;
  logger(message: string, ...args: unknown[]): void;
  /** The backoff budget ran out (a slow cycle or the stop follows). */
  onReconnectFailed(): void;
}

/**
 * The provider's join retry policy: ten backoff attempts (1 s doubling to
 * 30 s, up to 1 s jitter), then `MAX_OFFLINE_CYCLES` slow cycles a minute
 * apart, then `stopped`. `blocked` and `stopped` wait for a manual retry.
 * A hidden tab pauses a pending or newly scheduled retry until it is
 * visible again, within the same budget.
 */
export class ProviderReconnect {
  private readonly backoff = new RetryTimer(10);
  private readonly offline = new RetryTimer(
    MAX_OFFLINE_CYCLES,
    OFFLINE_RETRY_DELAY_MS,
    OFFLINE_RETRY_DELAY_MS
  );
  private resumeOnVisible = false;
  private stopVisibilityWatch: (() => void) | undefined;

  constructor(private readonly host: ProviderReconnectHost) {}

  /** Backoff attempts used in the current cycle. */
  get attempts() {
    return this.backoff.attempts;
  }

  watchVisibility() {
    this.stopVisibilityWatch = watchPageVisibility((visible) => {
      if (this.host.isDestroyed()) return;
      if (!visible) {
        if (!this.backoff.pending) return;
        this.host.logger(
          'page hidden during reconnect backoff — pausing timer'
        );
        this.backoff.cancel();
        this.resumeOnVisible = true;
        return;
      }
      // Only a retry paused while hidden resumes, within its budget: a
      // visibility change never restarts a cycle or drops a join in flight.
      if (!this.resumeOnVisible || this.host.isConnected()) return;
      this.resumeOnVisible = false;
      if (this.host.getState() === 'offline') this.resetAndReconnect();
      else this.schedule(true);
    });
  }

  /** The channel joined: the backoff budget refills. */
  onJoined() {
    this.backoff.reset();
  }

  /** Live sync is up (joined and hydrated): the slow cycles refill too. */
  onLive() {
    this.offline.reset();
  }

  schedule(immediate = false) {
    if (this.host.isDestroyed() || this.backoff.pending || this.halted())
      return;

    if (this.backoff.exhausted) {
      this.goOffline();
      return;
    }
    // A hidden tab waits, as a paused backoff does: becoming visible resumes.
    if (!isPageVisible()) return void (this.resumeOnVisible = true);

    const delay = this.backoff.schedule(
      () => {
        this.host.logger(`reconnect attempt ${this.backoff.attempts}`);
        this.host.rejoin();
      },
      immediate ? null : Math.random() * 1000
    ); // up to 1 s jitter
    this.host.logger(
      `scheduling reconnect attempt ${this.backoff.attempts + 1} in ${Math.round(delay)}ms`
    );
  }

  /** `blocked` and `stopped` wait for a manual retry. */
  private halted() {
    const state = this.host.getState();
    return state === 'blocked' || state === 'stopped';
  }

  /** The backoff budget is spent: run a slow cycle, or stop at the cap. */
  goOffline() {
    if (this.offline.exhausted) {
      this.host.setState('stopped');
    } else {
      this.host.setState('offline');
      if (!this.offline.pending)
        this.offline.schedule(() => {
          // Hidden tabs wait; becoming visible starts the due cycle.
          if (isPageVisible()) this.resetAndReconnect();
          else this.resumeOnVisible = true;
        });
    }
    this.host.onReconnectFailed();
  }

  /** Restart the automatic backoff; never leaves `blocked` or `stopped`. */
  resetAndReconnect() {
    if (this.host.isDestroyed() || this.host.isConnected() || this.halted())
      return;
    this.resumeOnVisible = false;
    this.backoff.reset();
    this.offline.cancel();
    if (this.host.getState() === 'offline') this.host.setState('reconnecting');
    this.host.rejoin();
  }

  /**
   * A user-initiated retry: the only way out of `blocked` (with a solved
   * Turnstile token) and `stopped`, and an immediate attempt from `offline`.
   */
  retryConnection(turnstileToken?: string) {
    // `connecting`: a join is already in flight, e.g. the widget refreshed
    // its token meanwhile; a second join would drop the first one's token.
    if (
      this.host.isDestroyed() ||
      this.host.isConnected() ||
      this.host.getState() === 'connecting'
    )
      return;
    const blocked = this.host.getState() === 'blocked';
    // Without a token the abuse guard refuses again and lowers the score.
    if (blocked && !turnstileToken) return;
    this.host.setState('connecting');
    this.resumeOnVisible = false;
    this.backoff.reset();
    this.offline.reset();
    if (blocked && turnstileToken && this.host.resumeBlocked(turnstileToken))
      return;
    this.host.rejoin();
  }

  destroy() {
    this.backoff.cancel();
    this.offline.cancel();
    this.stopVisibilityWatch?.();
    this.stopVisibilityWatch = undefined;
  }
}
