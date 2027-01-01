import type { AuthService, ParentUser } from '../auth/auth-service';
import type { Server } from '../data/parent-api';
import { disabledPush, type PushClient } from '../push/push-client';
import { forgetPhone, type NoticeApi, Notices } from './notices';
import { ParentController, type ParentReads } from './parent-controller';
import { Store } from './store';

/** What a sign-out could not finish; also the text that tells the parent. */
export type SignOutProblem = 'signOutUnconfirmed' | 'signOutIncomplete';

/** What the choice of server needs. Without it the app only has production. */
export type ServerChoice = {
  /** The servers the signed-in account may use. */
  list: () => Promise<Server[]>;
  staging: ParentReads & NoticeApi;
  /** The account that chose staging on this phone, if any. */
  stagingFor: () => string | null;
  setStagingFor: (accountId: string | null) => void;
};

export type AppSessionState = {
  /** False until the stored session has been read. */
  ready: boolean;
  user: ParentUser | null;
  controller: ParentController | null;
  notices: Notices | null;
  server: Server;
  /** Null until the server has told. */
  servers: Server[] | null;
  /** True after an alert led here, so the notifications open first. */
  fromAlert: boolean;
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

const production = {
  server: 'production',
  servers: null,
  fromAlert: false,
} satisfies Partial<AppSessionState>;

/** Owns the signed-in account and the data stores that belong to it. */
export class AppSession extends Store<AppSessionState> {
  constructor(
    private readonly auth: AuthService,
    private readonly api: ParentReads & NoticeApi,
    private readonly push: PushClient = disabledPush,
    private readonly choice?: ServerChoice
  ) {
    super({
      ready: false,
      user: null,
      controller: null,
      notices: null,
      ...production,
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
    const user = this.auth.currentUser;
    // The choice lasts as long as the session it was made in.
    if (this.choice && this.choice.stagingFor() !== user?.id) {
      this.choice.setStagingFor(null);
    }
    if (!user) this.silence();
    this.set({
      ...this.getSnapshot(),
      ...this.open(user),
      ready: true,
    });
    void this.checkServers();
  }

  /** Reads again which servers the account may use. */
  readonly checkServers = async (): Promise<void> => {
    const { user } = this.getSnapshot();
    if (!user || !this.choice) return;
    let servers: Server[];
    try {
      servers = await this.choice.list();
    } catch {
      // Offline, or a server version without the choice: nothing changes.
      return;
    }
    const state = this.getSnapshot();
    if (state.user?.id !== user.id) return;
    this.set({ ...state, servers });
    // An account made only for testing has nothing in production.
    if (!servers.includes('production')) this.useServer('staging');
  };

  /** Drops everything read from one server and reads from the other. */
  readonly useServer = (server: Server, fromAlert = false): void => {
    const state = this.getSnapshot();
    const { controller, notices, user, servers } = state;
    if (!user || !this.choice || server === state.server) return;
    this.choice.setStagingFor(server === 'staging' ? user.id : null);
    this.set({ ...state, ...this.open(user), servers, fromAlert });
    // Its phone stays registered: production's alerts go on during staging.
    controller?.dispose();
    notices?.dispose();
  };

  /** An alert was tapped while staging, which sends none, is on screen. */
  readonly onStagingTap = (listener: () => void): (() => void) =>
    this.push.onTap(listener);

  readonly signOut = async (): Promise<void> => {
    const { notices, user } = this.getSnapshot();
    // Two requests can both learn that the session ended.
    if (!user) return;
    this.close();
    // Removing the phone needs the session, so it goes first, and only briefly.
    // Only production sends alerts, so both servers end them the same way.
    const signOutProblem = await signOutProblemOf(
      this.auth.signOut(async () =>
        forgetPhone(this.api, this.push, notices?.phoneToken ?? null)
      )
    );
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
    if (!user) {
      // A sign-out has closed the account by now, and ends the alerts itself.
      if (state.user) this.silence();
      return;
    }
    this.set({ ...this.getSnapshot(), ...this.open(user) });
    void this.checkServers();
  }

  /** A signed-out phone shows no alerts. */
  private silence(): void {
    void this.push.forget().catch(() => undefined);
  }

  private open(user: ParentUser | null) {
    if (!user) {
      return { user: null, controller: null, notices: null, ...production };
    }
    const staging =
      this.choice?.stagingFor() === user.id ? this.choice.staging : null;
    const api = staging ?? this.api;
    // A late answer for this account must not sign out the next one.
    const lost = async () => {
      if (this.getSnapshot().controller === controller) await this.signOut();
    };
    const controller: ParentController = new ParentController(api, lost);
    const notices = new Notices(api, staging ? disabledPush : this.push, lost);
    void controller.refresh();
    void notices.refresh();
    return {
      user,
      controller,
      notices,
      ...production,
      server: staging ? ('staging' as const) : production.server,
      signOutProblem: null,
    };
  }

  private close(): void {
    const state = this.getSnapshot();
    const { controller, notices, user } = state;
    if (!controller && !user) return;
    this.choice?.setStagingFor(null);
    this.set({ ...state, ...this.open(null) });
    controller?.dispose();
    notices?.dispose();
  }
}
