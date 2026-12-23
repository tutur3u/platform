import type { AuthService, ParentUser } from '../auth/auth-service';
import type { ParentApi } from '../data/parent-api';
import { ParentController } from './parent-controller';
import { Store } from './store';

export type AppSessionState = {
  /** False until the stored session has been read. */
  ready: boolean;
  user: ParentUser | null;
  controller: ParentController | null;
  /** The last sign-out left the device, but the server did not confirm it. */
  signOutUnconfirmed: boolean;
};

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
      signOutUnconfirmed: false,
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
    try {
      const confirmed = await this.auth.signOut();
      const state = this.getSnapshot();
      // Someone may have signed in again while the server was slow.
      if (!confirmed && !state.user) {
        this.set({ ...state, signOutUnconfirmed: true });
      }
    } catch {
      console.warn('The stored session could not be fully removed.');
    }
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
    return { user, controller, signOutUnconfirmed: false };
  }

  private close(): void {
    const state = this.getSnapshot();
    const { controller, user } = state;
    if (!controller && !user) return;
    this.set({ ...state, user: null, controller: null });
    controller?.dispose();
  }
}
