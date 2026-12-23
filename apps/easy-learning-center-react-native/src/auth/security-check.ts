import { Store } from '../state/store';

/**
 * The platform's sign-in security check (Cloudflare Turnstile), as the
 * Tuturuuu mobile app runs it before password sign-in and code send.
 */
export interface SecurityChallenge {
  /**
   * Whether sign-in must carry a token. False only in development builds
   * without Turnstile configuration, where the local server skips it.
   */
  readonly required: boolean;
  /**
   * One fresh, single-use token for the action that asked, or null when the
   * person cancelled, `signal` aborted, or the check failed. Tokens are never
   * cached or handed to a second request.
   */
  obtain(signal: AbortSignal): Promise<string | null>;
}

/** Development builds with no Turnstile configuration. */
export const disabledSecurityChallenge: SecurityChallenge = {
  required: false,
  obtain: async () => null,
};

/**
 * What the host should render. Each phase and retry has a new `attempt`, so a
 * failed or expired widget is replaced by a fresh one, never reused.
 */
export type ChallengeState =
  | { phase: 'idle' }
  | { phase: 'background'; attempt: number }
  | { phase: 'dialog'; attempt: number; failed: boolean };

const idle: ChallengeState = { phase: 'idle' };

/**
 * A hidden solve first, then, only when Cloudflare wants interaction, a dialog
 * with the widget, Retry and Cancel. `SecurityCheckHost` renders the state and
 * reports what the widget did.
 */
export class TurnstileChallenge
  extends Store<ChallengeState>
  implements SecurityChallenge
{
  readonly required = true;
  private attempt = 0;
  private request = 0;
  private settle: ((token: string | null) => void) | null = null;

  constructor(
    readonly config: { siteKey: string; baseUrl: string },
    private readonly limits = {
      backgroundMs: 8_000,
      // A sign-in never waits forever on an unanswered check.
      dialogMs: 3 * 60_000,
    }
  ) {
    super(idle);
  }

  async obtain(signal: AbortSignal): Promise<string | null> {
    // A newer request replaces an unfinished one.
    this.settle?.(null);
    const request = ++this.request;
    if (signal.aborted) return null;
    const quiet = await this.run(
      { phase: 'background', attempt: ++this.attempt },
      signal,
      this.limits.backgroundMs
    );
    if (signal.aborted || request !== this.request) return null;
    if (quiet) return quiet;
    return this.run(
      { phase: 'dialog', attempt: ++this.attempt, failed: false },
      signal,
      this.limits.dialogMs
    );
  }

  /** Settles once, with null on abort or timeout. A late token is dropped. */
  private run(state: ChallengeState, signal: AbortSignal, limitMs: number) {
    return new Promise<string | null>((resolve) => {
      const finish = (token: string | null) => {
        if (this.settle !== finish) return;
        this.settle = null;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        this.set(idle);
        resolve(token || null);
      };
      const onAbort = () => finish(null);
      const timer = setTimeout(onAbort, limitMs);
      signal.addEventListener('abort', onAbort);
      this.settle = finish;
      this.set(state);
    });
  }

  private isCurrent(attempt: number): boolean {
    const state = this.getSnapshot();
    return state.phase !== 'idle' && state.attempt === attempt;
  }

  /** Only the current widget's token counts. */
  readonly onToken = (attempt: number, token: string): void => {
    if (token && this.isCurrent(attempt)) this.settle?.(token);
  };

  readonly onFailure = (attempt: number): void => {
    const state = this.getSnapshot();
    if (!this.isCurrent(attempt)) return;
    if (state.phase === 'dialog') this.set({ ...state, failed: true });
    else this.settle?.(null);
  };

  readonly retry = (): void => {
    if (this.getSnapshot().phase !== 'dialog') return;
    this.set({ phase: 'dialog', attempt: ++this.attempt, failed: false });
  };

  readonly cancel = (): void => this.settle?.(null);
}
