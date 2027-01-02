import type { AccountUser, AuthService } from '../auth/auth-service';
import type { AccountReads } from '../data/account-api';
import type { TaskService } from '../data/task-api';
import { hideAmounts } from './amounts-visibility';
import type { LastWorkspace } from './last-workspace';
import { Store } from './store';
import { TasksController } from './tasks-controller';
import { UnsavedDrafts } from './unsaved-drafts';

/** What a sign-out could not finish; also the text that tells the person. */
export type SignOutProblem = 'signOutUnconfirmed' | 'signOutIncomplete';

export type SignInNotice =
  | SignOutProblem
  | 'connectedSessionEnded'
  /** The session ended before the server confirmed a new task. */
  | 'connectedSessionEndedTask';

export type AppSessionState = {
  /** False until the stored session has been read. */
  ready: boolean;
  user: AccountUser | null;
  controller: TasksController | null;
  notice: SignInNotice | null;
  /** The session is over, but a page with unsaved text is still open. */
  refused: boolean;
};

/** Null when the server confirmed and the device kept nothing. */
export function signOutProblemOf(
  signOut: Promise<boolean>
): Promise<SignOutProblem | null> {
  return signOut.then(
    (confirmed) => (confirmed ? null : 'signOutUnconfirmed'),
    // Only the device's own storage throws; an unreachable server does not.
    () => 'signOutIncomplete'
  );
}

/** What this phone keeps for each account while the app is closed. */
export interface KeptForAccounts {
  readonly forget: (userId: string) => Promise<void>;
  readonly openFor?: (userId: string) => void;
}

/** Owns the signed-in account and everything read for it. */
export class AppSession extends Store<AppSessionState> {
  /** One for each open page with unsaved text. */
  private readonly holders = new Set<object>();
  /** They outlive an ended session, not a sign-out. */
  readonly drafts = new UnsavedDrafts();

  constructor(
    private readonly auth: AuthService,
    private readonly api: AccountReads,
    private readonly tasks: TaskService,
    private readonly kept: readonly KeptForAccounts[] = [],
    private readonly lastWorkspace?: LastWorkspace
  ) {
    super({
      ready: false,
      user: null,
      controller: null,
      notice: null,
      refused: false,
    });
  }

  async start(): Promise<void> {
    try {
      await this.auth.start();
    } catch {
      // A session that cannot be restored opens at sign-in, never a blank app.
    }
    this.auth.onUserChange((user) => this.onUser(user));
    this.set({
      ...this.getSnapshot(),
      ...this.open(this.auth.currentUser),
      ready: true,
    });
  }

  readonly signOut = (): Promise<void> => {
    const { user } = this.getSnapshot();
    const ended = this.end(null);
    // Nothing can be kept any more, now that the account is closed.
    if (user) for (const kept of this.kept) void kept.forget(user.id);
    void this.lastWorkspace?.forget();
    return ended;
  };

  /** The server no longer accepts the session. */
  readonly expire = (): void => {
    if (!this.keepsPage()) this.signInAgain();
  };

  /** Opens the sign-in. Text that is not saved is lost. */
  readonly signInAgain = (): void => {
    void this.end('connectedSessionEnded');
  };

  /**
   * Until the returned function is called, an ended session is only shown,
   * because the sign-in would take unsaved text along. Signing out and another
   * account do not wait for it.
   */
  readonly holdSignIn = (): (() => void) => {
    const holder = {};
    this.holders.add(holder);
    return () => this.release(holder);
  };

  private release(holder: object): void {
    const { refused, controller } = this.getSnapshot();
    if (!this.holders.delete(holder)) return;
    if (this.holders.size === 0 && refused && controller) {
      void this.checkAgain(controller);
    }
  }

  /** One request tells whether the session is still refused. */
  private async checkAgain(controller: TasksController): Promise<void> {
    await controller.syncWorkspaces();
    const state = this.getSnapshot();
    if (state.controller !== controller || !state.refused) return;
    // Another page can hold by now, and keeps the notice until it is accepted.
    const accepted = controller.getSnapshot().workspacesLoad === 'ready';
    if (accepted || this.holders.size === 0) {
      this.set({ ...state, refused: false });
    }
  }

  private keepsPage(): boolean {
    const state = this.getSnapshot();
    if (!state.user || this.holders.size === 0) return false;
    if (!state.refused) this.set({ ...state, refused: true });
    return true;
  }

  private async end(reason: SignInNotice | null): Promise<void> {
    // Two requests can both learn that the session ended.
    const { user } = this.getSnapshot();
    if (!user) return;
    this.close(reason);
    if (!reason) this.drafts.forget(user.id);
    const problem = await signOutProblemOf(this.auth.signOut());
    const state = this.getSnapshot();
    // Someone may have signed in again while the server was slow. An ended
    // session needs no confirmation.
    if (state.user || !problem) return;
    if (reason && problem === 'signOutUnconfirmed') return;
    this.set({ ...state, notice: problem });
  }

  private onUser(user: AccountUser | null): void {
    const state = this.getSnapshot();
    if (user && user.id === state.user?.id) {
      // The phone could renew the session, so it is not over.
      if (user.email !== state.user.email || state.refused) {
        this.set({ ...state, user, refused: false });
      }
      return;
    }
    if (!user && !state.user) return;
    // The phone gave up a session that could not be renewed. A sign-out by the
    // person has already closed the account here.
    if (!user && this.keepsPage()) return;
    // A different account, or none: nothing read for the earlier one stays.
    this.close(user ? null : 'connectedSessionEnded');
    if (user) this.set({ ...this.getSnapshot(), ...this.open(user) });
  }

  private open(user: AccountUser | null) {
    if (!user) return { user: null, controller: null };
    for (const kept of this.kept) kept.openFor?.(user.id);
    const last = this.lastWorkspace;
    void last?.keepOnlyFor(user.id);
    const controller = new TasksController(this.api, this.expire, {
      userId: user.id,
      service: this.tasks,
      ...(last && {
        last: {
          read: () => last.read(user.id),
          keep: (id: string) => last.keep(user.id, id),
        },
      }),
    });
    void controller.refresh();
    return { user, controller, notice: null };
  }

  private close(notice: SignInNotice | null): void {
    const state = this.getSnapshot();
    if (!state.user) return;
    const told =
      notice === 'connectedSessionEnded' &&
      state.controller?.unfinished === 'maybeCreated'
        ? 'connectedSessionEndedTask'
        : notice;
    hideAmounts();
    this.holders.clear();
    this.set({
      ...state,
      user: null,
      controller: null,
      notice: told,
      refused: false,
    });
    state.controller?.dispose();
  }
}
