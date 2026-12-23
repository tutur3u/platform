import type { AuthService, ParentUser } from '../auth/auth-service';
import type { ParentApi } from '../data/parent-api';
import { ParentController } from './parent-controller';
import { Store } from './store';

/** What a sign-out could not finish; also the text that tells the parent. */
export type SignOutProblem = 'signOutUnconfirmed' | 'signOutIncomplete';

export type AppSessionState = {
  /** False until the stored session has been read. */
  ready: boolean;
  user: ParentUser | null;
  controller: ParentController | null;
  signOutProblem: SignOutProblem | null;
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

/** Owns the signed-in account and the one controller that belongs to it. */
export class AppSession extends Store<AppSessionState> {
  constructor(
    private readonly auth: AuthService,
    private readonly api: Pick<ParentApi, 'children' | 'child'>
  ) {
    super({
      ready: false,
      user: null,
      controller: null,
      signOutProblem: null,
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

  readonly signOut = async (): Promise<void> => {
    this.close();
    const signOutProblem = await signOutProblemOf(this.auth.signOut());
    const state = this.getSnapshot();
    // Someone may have signed in again while the server was slow.
    if (signOutProblem && !state.user) this.set({ ...state, signOutProblem });
  };

  private onUser(user: ParentUser | null): void {
    const state = this.getSnapshot();
    if (user && user.id === state.user?.id) {
      if (user.email !== state.user.email) this.set({ ...state, user });
      return;
    }
    // A different account (or none): discard every prior account's data.
    this.close();
    if (user) this.set({ ...this.getSnapshot(), ...this.open(user) });
  }

  private open(user: ParentUser | null) {
    if (!user) return { user: null, controller: null };
    const controller = new ParentController(this.api, this.signOut);
    void controller.refresh();
    return { user, controller, signOutProblem: null };
  }

  private close(): void {
    const state = this.getSnapshot();
    const { controller, user } = state;
    if (!controller && !user) return;
    this.set({ ...state, user: null, controller: null });
    controller?.dispose();
  }
}
