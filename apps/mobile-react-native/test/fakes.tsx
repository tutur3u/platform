// Synthetic fixtures only. No real people, IDs or accounts.
import { render } from '@testing-library/react-native';
import type {
  AccountUser,
  AuthResult,
  AuthService,
} from '../src/auth/auth-service';
import {
  ProviderAvailability,
  SIGN_IN_SETTINGS_PATH,
} from '../src/auth/provider-availability';
import type {
  IdentityAnswer,
  Provider,
  ProviderIdentity,
} from '../src/auth/provider-identity';
import type { SecurityChallenge } from '../src/auth/security-check';
import { ConnectedApp } from '../src/connected/ConnectedApp';
import {
  type ConnectedFeature,
  connectedFeatures,
} from '../src/connected/shell/features';
import { AccountApi } from '../src/data/account-api';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import type { Fetch } from '../src/data/request';
import { TaskApi, type TaskService } from '../src/data/task-api';
import type { ServerAccess } from '../src/data/workspace-access';
import type { Locale } from '../src/l10n';
import { AppSession } from '../src/state/app-session';
import {
  type AppearanceFile,
  AppearanceStore,
} from '../src/state/appearance-store';
import { FakeEntry } from './kept-entry';

export type FakeResponse = {
  status: number;
  body: string;
  headers?: Record<string, string>;
};
type Route = () => FakeResponse;

export const json = (body: unknown, status = 200): FakeResponse => ({
  status,
  body: JSON.stringify(body),
});

export const headersOf = (values: Record<string, string> = {}) =>
  ({
    get: (name: string) => values[name.toLowerCase()] ?? null,
  }) as unknown as Headers;

/** Records every request and answers from `routes` keyed by path. */
export class FakeBackend {
  readonly requests: { path: string; url: string; init: RequestInit }[] = [];

  /** Bodies that need their own time, keyed by path. */
  readonly bodies: Record<string, () => Promise<string>> = {};

  constructor(readonly routes: Record<string, Route>) {}

  readonly fetch: Fetch = async (url, init) => {
    const path = url.replace(/^https:\/\/[^/]+/, '');
    this.requests.push({ path, url, init });
    const answer = this.routes[path]?.() ?? { status: 404, body: '' };
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: this.bodies[path] ?? (async () => answer.body),
    } as Response;
  };
}

export const WORKSPACES_PATH = '/api/v1/workspaces';
export const tasksPath = (wsId: string, personal: boolean, page = 0) =>
  `/api/v1/users/me/tasks?wsId=${wsId}&isPersonal=${personal}&completedPage=${page}&completedLimit=20`;

export const workspaceJson = (id: string, extra: object = {}) => ({
  id,
  name: `Workspace ${id}`,
  avatar_url: null,
  personal: false,
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
});

export const taskJson = (id: string, extra: object = {}) => ({
  id,
  name: `Task ${id}`,
  priority: 'high',
  end_date: null,
  list: { id: 'l-1', name: 'Doing', board: { id: 'b-1', name: 'Launch' } },
  ...extra,
});

export const tasksJson = (groups: object = {}) => ({
  overdue: [],
  today: [],
  upcoming: [],
  completed: [],
  hasMoreCompleted: false,
  ...groups,
});

/** A personal workspace and a team, with one task each. */
export const twoWorkspaces = () =>
  new FakeBackend({
    [WORKSPACES_PATH]: () =>
      json([
        workspaceJson('team'),
        workspaceJson('mine', { name: 'Personal', personal: true }),
      ]),
    [tasksPath('mine', true)]: () =>
      json(tasksJson({ upcoming: [taskJson('t-mine')] })),
    [tasksPath('team', false)]: () =>
      json(tasksJson({ upcoming: [taskJson('t-team')] })),
  });

export const apiFor = (
  backend: FakeBackend,
  token: () => Promise<string | null> = async () => 'token-1'
) =>
  new AccountApi({
    apiBase: 'https://platform.example.test',
    tasksBase: 'https://tasks.example.test/',
    token,
    fetch: backend.fetch,
  });

/** The task routes over the same fake server, with predictable new IDs. */
export const tasksFor = (
  backend: FakeBackend,
  token: () => Promise<string | null> = async () => 'token-1',
  challenge: SecurityChallenge = new FakeChallenge()
): TaskService => {
  let ids = 0;
  return new TaskApi({
    tasksBase: 'https://tasks.example.test/',
    token,
    fetch: backend.fetch,
    challenge,
    newId: () => `new-${++ids}`,
  });
};

/** Answers with `next`, or holds each request until `answer` is called. */
export class FakeIdentity implements ProviderIdentity {
  readonly providers: readonly Provider[] = ['google', 'apple'];
  next: IdentityAnswer | null = { outcome: 'cancelled' };
  readonly requested: Provider[] = [];
  readonly waiting: ((answer: IdentityAnswer) => void)[] = [];
  cancels = 0;
  signOuts = 0;

  request(provider: Provider): Promise<IdentityAnswer> {
    this.requested.push(provider);
    if (this.next) return Promise.resolve(this.next);
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  cancel() {
    this.cancels++;
  }

  async signOut() {
    this.signOuts++;
  }
}

export const settingsPath = (platform: 'ios' | 'android') =>
  `${SIGN_IN_SETTINGS_PATH}?client=mobile&platform=${platform}`;

/** What the server says about the provider buttons. */
export const availabilityFor = (
  answer: Route,
  supported: readonly Provider[] = ['google', 'apple']
) => {
  const server = new FakeBackend({ [settingsPath('ios')]: answer });
  const availability = new ProviderAvailability({
    supported,
    apiBase: 'https://platform.example.test/',
    platform: 'ios',
    fetch: server.fetch,
  });
  return { availability, server };
};

export class FakeAuth implements AuthService {
  currentUser: AccountUser | null;
  pendingSecondFactorEmail: string | null = null;
  nextResult: AuthResult = { status: 'ok' };
  nextMfaFailure: Extract<AuthResult, { status: 'failed' }> | null = null;
  /** Primary sign-in leaves a partial session that needs `mfaCode`. */
  requireSecondFactor = false;
  mfaCode = '654321';
  readonly calls: string[] = [];
  /** Security check tokens each request carried, in order. */
  readonly tokens: (string | null | undefined)[] = [];
  signOuts = 0;
  signInsBegun = 0;
  /** Whether the server confirms a sign-out. */
  confirmsSignOut = true;
  /** Whether the device deletes the stored session at sign-out. */
  forgetsSession = true;
  private readonly listeners: ((user: AccountUser | null) => void)[] = [];

  constructor(user: AccountUser | null = null) {
    this.currentUser = user;
  }

  emit(user: AccountUser | null) {
    this.currentUser = user;
    for (const listener of this.listeners) listener(user);
  }

  async start() {}

  onUserChange(listener: (user: AccountUser | null) => void) {
    this.listeners.push(listener);
  }

  async accessToken() {
    return this.currentUser ? 'token-1' : null;
  }

  beginSignIn() {
    this.signInsBegun++;
  }

  async passwordLogin(
    email: string,
    _password: string,
    token?: string | null
  ): Promise<AuthResult> {
    this.calls.push(`password:${email}`);
    this.tokens.push(token);
    if (this.nextResult.status !== 'ok') return this.nextResult;
    if (this.requireSecondFactor) {
      this.pendingSecondFactorEmail = email;
      return { status: 'secondFactor' };
    }
    this.emit({ id: `user-${email}`, email });
    return this.nextResult;
  }

  /** Holds a provider sign-in until it is resolved. */
  holdProvider: ((result: AuthResult) => void)[] | null = null;
  providerCancels = 0;

  async providerLogin(provider: Provider): Promise<AuthResult> {
    this.calls.push(`provider:${provider}`);
    const { holdProvider } = this;
    if (holdProvider) {
      return new Promise((resolve) => holdProvider.push(resolve));
    }
    if (this.nextResult.status !== 'ok') return this.nextResult;
    const email = `${provider}@example.test`;
    if (this.requireSecondFactor) {
      this.pendingSecondFactorEmail = email;
      return { status: 'secondFactor' };
    }
    this.emit({ id: `user-${email}`, email });
    return this.nextResult;
  }

  cancelProviderLogin() {
    this.providerCancels++;
  }

  async verifySecondFactor(code: string): Promise<AuthResult> {
    this.calls.push(`mfa:${code}`);
    const email = this.pendingSecondFactorEmail;
    if (!email) return { status: 'failed', failure: 'sessionLost' };
    const failure = this.nextMfaFailure;
    if (failure) {
      this.nextMfaFailure = null;
      if (failure.failure === 'mfaRequired') {
        this.pendingSecondFactorEmail = null;
      }
      return failure;
    }
    if (code !== this.mfaCode) {
      return { status: 'failed', failure: 'mfaInvalidCode' };
    }
    this.pendingSecondFactorEmail = null;
    this.emit({ id: `user-${email}`, email });
    return { status: 'ok' };
  }

  async cancelSecondFactor() {
    this.calls.push('mfaCancel');
    this.pendingSecondFactorEmail = null;
    return this.signOut();
  }

  async signOut() {
    this.signOuts++;
    this.emit(null);
    if (!this.forgetsSession) throw new Error('synthetic');
    return this.confirmsSignOut;
  }
}

/**
 * A security check that hands out a new token per call, or holds until
 * cancelled when `hold` is set.
 */
export class FakeChallenge implements SecurityChallenge {
  issued = 0;
  hold = false;
  failNext = false;

  constructor(readonly required = true) {}

  async obtain(signal: AbortSignal): Promise<string | null> {
    if (this.hold) {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve());
      });
      return null;
    }
    if (this.failNext) {
      this.failNext = false;
      return null;
    }
    return `synthetic-check-${++this.issued}`;
  }
}

/** The app opens with the tasks, for tests that are not about Home. */
export const withoutHome = connectedFeatures.filter(({ id }) => id !== 'home');

/** Renders the whole app on fakes, with its first load finished. */
export async function renderApp<Auth extends AuthService = FakeAuth>(
  options: {
    auth?: Auth;
    backend?: FakeBackend;
    challenge?: SecurityChallenge;
    providers?: ProviderAvailability;
    locale?: Locale;
    missingConfig?: string[];
    features?: readonly ConnectedFeature[];
    appearance?: AppearanceFile;
    homeLayout?: ServerAccess['homeLayout'];
    keptAdds?: KeptAdds;
    keptEntries?: KeptEntries;
  } = {}
) {
  const auth = options.auth ?? (new FakeAuth() as AuthService as Auth);
  const backend = options.backend ?? twoWorkspaces();
  const token = () => auth.accessToken();
  const challenge = options.challenge ?? new FakeChallenge();
  const keptAdds = options.keptAdds ?? new KeptAdds(new FakeEntry());
  const keptEntries = options.keptEntries ?? new KeptEntries(new FakeEntry());
  const server: ServerAccess = {
    ...(options.homeLayout && { homeLayout: options.homeLayout }),
    apiBase: 'https://platform.example.test',
    tasksBase: 'https://tasks.example.test/',
    financeBase: 'https://finance.example.test/',
    calendarBase: 'https://calendar.example.test/',
    token,
    fetch: backend.fetch,
    challenge,
    newId: () => 'feature-new',
    keptAdds,
    keptEntries,
  };
  const session = new AppSession(
    auth,
    apiFor(backend, token),
    tasksFor(backend, token, challenge),
    [keptAdds, keptEntries]
  );
  await session.start();
  await render(
    <ConnectedApp
      features={options.features ?? withoutHome}
      services={{
        auth,
        session,
        server,
        challenge,
        providers:
          options.providers ??
          availabilityFor(() => json({ otpEnabled: false })).availability,
        pictureHosts: ['pictures.example.test'],
        missingConfig: options.missingConfig ?? [],
        appearance: new AppearanceStore(
          options.appearance ?? { read: () => null, write: () => {} }
        ),
        locale: options.locale ?? 'en',
        version: { name: '1.0.0', build: '7' },
      }}
    />
  );
  return { auth, backend, session };
}
