import type {
  CanaryAnswer,
  CanaryInvitation,
  CanaryInvitationService,
  CanaryStatus,
} from '../data/canary-invitation-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

/**
 * `gone` is a server without the invitations, where the website may have them.
 * With `forbidden` this account gets none, there neither.
 */
export type CanaryHidden = 'gone' | 'forbidden';

export interface CanaryState {
  readonly load: LoadState;
  /** Why what is shown may be out of date. */
  readonly failure: RequestFailure | null;
  readonly status: CanaryStatus | null;
  /** Why there is nothing to show, whatever was shown before. */
  readonly hidden: CanaryHidden | null;
  readonly answering: CanaryAnswer | null;
  /** Why the last answer did not go through. */
  readonly problem: RequestFailure | null;
  /** Seconds the server asked to wait for. Nothing is sent before they are over. */
  readonly wait: number | null;
}

/** When the server does not say how long. */
const USUAL_WAIT = 60;

export interface CanaryOptions {
  readonly api: CanaryInvitationService;
  /** Aborted when the account leaves the screen. */
  readonly signal: AbortSignal;
  readonly onSessionEnded: () => void;
}

const unread = {
  load: 'loading',
  failure: null,
  status: null,
  hidden: null,
  answering: null,
  problem: null,
  wait: null,
} as const;

/** A timer for longer than this would end at once. */
const LONGEST_TIMER = 2 ** 31 - 1;

const nothing = (hidden: CanaryHidden) =>
  ({
    load: 'ready',
    failure: null,
    hidden,
    status: null,
    problem: null,
  }) as const;
const hides = (failure: RequestFailure): failure is CanaryHidden =>
  failure === 'gone' || failure === 'forbidden';

/**
 * One account's invitation to desktop Canary. An answer leaves the phone once,
 * when the person gives it. When nobody knows what became of it, or another
 * device was faster, the server is read and the person decides again.
 */
export class CanaryController extends Store<CanaryState> {
  /** A read that began before an answer says nothing about it. */
  private run = 0;
  private waitUntil = 0;

  constructor(private readonly options: CanaryOptions) {
    super(unread);
  }

  /** Nothing can be answered until the server was read once more. */
  readonly expire = (): void => {
    if (!this.getSnapshot().answering) this.patch({ load: 'loading' });
  };

  readonly load = async (): Promise<void> => {
    if (this.getSnapshot().answering) return;
    if (Date.now() < this.waitUntil) {
      this.patch({ load: 'failed', failure: 'rateLimited' });
    } else await this.read();
  };

  /** `shown` is the invitation the person saw when they answered. */
  readonly answer = async (
    answer: CanaryAnswer,
    shown: CanaryInvitation
  ): Promise<void> => {
    const { api, signal } = this.options;
    const { load, status, failure, answering, wait } = this.getSnapshot();
    const now = status?.invitation;
    if (answering || load !== 'ready' || failure || wait) return;
    if (signal.aborted) return;
    if (now?.id !== shown.id || now.state !== shown.state) return;
    if (!now.answers.includes(answer)) return;
    this.run += 1;
    this.patch({ answering: answer, problem: null, load: 'ready' });
    try {
      this.patch({ status: await api.answer(shown.id, answer, signal) });
    } catch (error) {
      if (signal.aborted) return;
      const problem = this.failureOf(error);
      if (hides(problem)) return this.patch(nothing(problem));
      const isKnown = problem !== 'conflict' && problem !== 'unconfirmed';
      if (!isKnown) await this.read();
      if (this.getSnapshot().hidden) return;
      this.patch({
        problem: !isKnown && this.isDone(answer, shown) ? null : problem,
      });
    } finally {
      this.patch({ answering: null });
    }
  };

  private async read(): Promise<void> {
    const { api, signal } = this.options;
    const run = ++this.run;
    const update = (change: Partial<CanaryState>) => {
      if (run === this.run) this.patch(change);
    };
    update({ load: 'loading' });
    try {
      const status = await api.status(signal);
      update({ load: 'ready', failure: null, hidden: null, status });
    } catch (error) {
      if (signal.aborted) return;
      // What is late says nothing about the session or the invitation.
      if (run !== this.run) return this.prolong(error);
      const failure = this.failureOf(error);
      update(
        hides(failure)
          ? nothing(failure)
          : {
              load: 'failed',
              failure,
              // An answer for somebody else must not stay on the screen either.
              ...(failure === 'malformed' && { status: null }),
            }
      );
    }
  }

  /** Whether the server now holds what the person asked for. */
  private isDone(answer: CanaryAnswer, shown: CanaryInvitation): boolean {
    const { status, failure } = this.getSnapshot();
    if (!status || failure) return false;
    const { invitation } = status;
    return answer === 'accept'
      ? invitation?.id === shown.id && invitation.state === 'active'
      : invitation === null;
  }

  private failureOf(error: unknown): RequestFailure {
    const failure = requestFailureOf(error, this.options.signal);
    if (failure === 'signInAgain') this.options.onSessionEnded();
    if (failure === 'rateLimited') {
      this.waitFor(
        (error instanceof RequestError && error.retryAfter) || USUAL_WAIT
      );
    }
    return failure;
  }

  /** A late answer can only make a wait longer that is under way. */
  private prolong(error: unknown): void {
    if (!(error instanceof RequestError) || !error.retryAfter) return;
    if (error.failure !== 'rateLimited' || Date.now() >= this.waitUntil) return;
    this.waitFor(error.retryAfter);
  }

  private waitFor(seconds: number): void {
    const { signal } = this.options;
    const until = Date.now() + seconds * 1000;
    // The longest one that the server asked for holds.
    if (until <= this.waitUntil) return;
    this.waitUntil = until;
    this.patch({ wait: seconds });
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => clearTimeout(timer);
    const end = () => {
      if (signal.aborted) return;
      const left = until - Date.now();
      // One timer alone cannot measure a very long wait.
      if (this.waitUntil === until && left > 0) {
        timer = setTimeout(end, Math.min(left, LONGEST_TIMER));
        return;
      }
      signal.removeEventListener('abort', stop);
      if (this.waitUntil !== until) return;
      this.waitUntil = 0;
      const { problem } = this.getSnapshot();
      this.patch({
        wait: null,
        problem: problem === 'rateLimited' ? null : problem,
      });
      // What is shown has to be current before it can be answered.
      void this.load();
    };
    timer = setTimeout(end, Math.min(seconds * 1000, LONGEST_TIMER));
    signal.addEventListener('abort', stop);
  }

  /** Nothing is shown any more once the account left. */
  private patch(change: Partial<CanaryState>): void {
    if (this.options.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
