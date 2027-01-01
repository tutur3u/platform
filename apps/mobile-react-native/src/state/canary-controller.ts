import type {
  CanaryAnswer,
  CanaryInvitation,
  CanaryInvitationService,
  CanaryStatus,
} from '../data/canary-invitation-api';
import {
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface CanaryState {
  readonly load: LoadState;
  /** Why what is shown may be out of date. */
  readonly failure: RequestFailure | null;
  readonly status: CanaryStatus | null;
  /** False when this server or account has no such thing. */
  readonly supported: boolean;
  readonly answering: CanaryAnswer | null;
  /** Why the last answer did not go through. */
  readonly problem: RequestFailure | null;
}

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
  supported: true,
  answering: null,
  problem: null,
} as const;

/**
 * One account's invitation to desktop Canary. An answer leaves the phone once,
 * when the person gives it. When nobody knows what became of it, or another
 * device was faster, the server is read and the person decides again.
 */
export class CanaryController extends Store<CanaryState> {
  /** A read that began before an answer says nothing about it. */
  private run = 0;

  constructor(private readonly options: CanaryOptions) {
    super(unread);
  }

  readonly load = async (): Promise<void> => {
    if (!this.getSnapshot().answering) await this.read();
  };

  /** `shown` is the invitation the person saw when they answered. */
  readonly answer = async (
    answer: CanaryAnswer,
    shown: CanaryInvitation
  ): Promise<void> => {
    const { api, signal } = this.options;
    const { status, failure, answering } = this.getSnapshot();
    const now = status?.invitation;
    if (answering || failure || signal.aborted) return;
    if (now?.id !== shown.id || now.state !== shown.state) return;
    if (!now.answers.includes(answer)) return;
    this.run += 1;
    this.patch({ answering: answer, problem: null, load: 'ready' });
    try {
      this.patch({ status: await api.answer(shown.id, answer, signal) });
    } catch (error) {
      const problem = this.failureOf(error);
      const isKnown = problem !== 'conflict' && problem !== 'unconfirmed';
      if (!isKnown) await this.read();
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
      update({ load: 'ready', failure: null, supported: true, status });
    } catch (error) {
      const failure = this.failureOf(error);
      const isMissing = failure === 'gone' || failure === 'forbidden';
      update(
        isMissing
          ? { load: 'ready', failure: null, supported: false, status: null }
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
    const { status, failure, supported } = this.getSnapshot();
    if (!status || failure || !supported) return false;
    const { invitation } = status;
    return answer === 'accept'
      ? invitation?.id === shown.id && invitation.state === 'active'
      : invitation === null;
  }

  private failureOf(error: unknown): RequestFailure {
    const failure = requestFailureOf(error, this.options.signal);
    if (failure === 'signInAgain') this.options.onSessionEnded();
    return failure;
  }

  /** Nothing is shown any more once the account left. */
  private patch(change: Partial<CanaryState>): void {
    if (this.options.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
