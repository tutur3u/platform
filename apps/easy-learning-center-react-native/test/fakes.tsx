// Synthetic fixtures only. No real people, IDs or accounts.
import { fireEvent, render, screen } from '@testing-library/react-native';
import type {
  AuthResult,
  AuthService,
  ParentUser,
} from '../src/auth/auth-service';
import type { SecurityChallenge } from '../src/auth/security-check';
import { CHILDREN_PATH, NOTICES_PATH, ParentApi } from '../src/data/parent-api';
import type { Fetch } from '../src/data/request';
import type { Language } from '../src/l10n/strings';
import type { PushClient, PushPermission } from '../src/push/push-client';
import { AppSession, type ServerChoice } from '../src/state/app-session';
import { App, type AppServices } from '../src/ui/app';

import {
  childA,
  childB,
  childrenJson,
  detailJson,
  invoiceId,
  invoiceJson,
  reportId,
  reportJson,
  reportsJson,
} from '../src/internal/family';
export {
  childA,
  childB,
  parent,
  invoiceId,
  gradeId,
  childrenJson,
  detailJson,
  reportId,
  olderReportId,
  reportsJson,
  lessonJson,
  recordsJson,
  reportJson,
  invoiceJson,
  noticeIds,
  noticesJson,
  dailyId,
  olderDailyId,
  dailyJson,
  handInDailyId,
  handInDailyJson,
  classDayJson,
  questionIds,
} from '../src/internal/family';

export type FakeResponse = {
  status: number;
  body: string;
  headers?: Record<string, string>;
};
type Route = () => FakeResponse | Promise<FakeResponse>;

export const json = (body: unknown, status = 200): FakeResponse => ({
  status,
  body: JSON.stringify(body),
});
export const status = (code: number, body = ''): FakeResponse => ({
  status: code,
  body,
});

export const headersOf = (values: Record<string, string> = {}) =>
  ({
    get: (name: string) => values[name.toLowerCase()] ?? null,
  }) as unknown as Headers;

/** Records every request and answers from `routes` keyed by path. */
export class FakeBackend {
  readonly requests: { path: string; url: string; init: RequestInit }[] = [];

  constructor(
    readonly routes: Record<string, Route>,
    /** The center its answers name; older servers name none. */
    public from?: string
  ) {}

  readonly fetch: Fetch = async (url, init) => {
    const path = url.replace(/^https:\/\/[^/]+/, '');
    this.requests.push({ path, url, init });
    const made = this.routes[path]?.() ?? status(404);
    const answer = made instanceof Promise ? await made : made;
    return {
      status: answer.status,
      headers: headersOf({
        ...(this.from && { 'x-easy-server': this.from }),
        ...answer.headers,
      }),
      text: async () => answer.body,
    } as Response;
  };
}

export const childPath = (id: string) => `${CHILDREN_PATH}/${id}`;
export const reportsPath = (id: string) => `${childPath(id)}/reports`;
export const reportPath = (id: string, report = reportId) =>
  `${reportsPath(id)}/${report}`;

export const invoicePath = (id: string) =>
  `${childPath(id)}/invoices/${invoiceId}`;

/** Everything one linked child answers with. */
export const childRoutes = (id: string, options?: { empty?: boolean }) => ({
  [childPath(id)]: () => json(detailJson(id, options)),
  [reportsPath(id)]: () => json(reportsJson(id, options)),
  [reportPath(id)]: () => json(reportJson(id)),
  [invoicePath(id)]: () => json(invoiceJson(id)),
});

export const apiFor = (
  backend: FakeBackend,
  token: string | null = 'token-1'
) =>
  new ParentApi({
    apiBase: 'https://api.example.test',
    token: async () => token,
    fetch: backend.fetch,
  });

export const twoChildren = () =>
  new FakeBackend({
    [CHILDREN_PATH]: () => json(childrenJson()),
    [NOTICES_PATH]: () => json({ notices: [] }),
    ...childRoutes(childA),
    ...childRoutes(childB, { empty: true }),
  });

export class FakeAuth implements AuthService {
  currentUser: ParentUser | null;
  pendingSecondFactorEmail: string | null = null;
  nextResult: AuthResult = { status: 'ok' };
  nextMfaFailure: Extract<AuthResult, { status: 'failed' }> | null = null;
  /** Primary sign-in leaves a partial session that needs `mfaCode`. */
  requireSecondFactor = false;
  mfaCode = '654321';
  /** The platform's answer about sign-in codes. */
  codeSignIn: () => Promise<boolean> = async () => true;
  readonly calls: string[] = [];
  /** Security check tokens each request carried, in order. */
  readonly tokens: (string | null | undefined)[] = [];
  signOuts = 0;
  signInsBegun = 0;
  /** Whether the server confirms a sign-out. */
  confirmsSignOut = true;
  /** Whether the device deletes the stored session at sign-out. */
  forgetsSession = true;
  private readonly listeners: ((user: ParentUser | null) => void)[] = [];

  constructor(user: ParentUser | null = null) {
    this.currentUser = user;
  }

  emit(user: ParentUser | null) {
    this.currentUser = user;
    for (const listener of this.listeners) listener(user);
  }

  async start() {}

  onUserChange(listener: (user: ParentUser | null) => void) {
    this.listeners.push(listener);
  }

  async accessToken() {
    return this.currentUser ? 'token-1' : null;
  }

  beginSignIn() {
    this.signInsBegun++;
  }

  private primary(email: string): AuthResult {
    if (this.nextResult.status !== 'ok') return this.nextResult;
    if (this.requireSecondFactor) {
      this.pendingSecondFactorEmail = email;
      return { status: 'secondFactor' };
    }
    this.emit({ id: `parent-${email}`, email });
    return this.nextResult;
  }

  async passwordLogin(email: string, _password: string, token?: string | null) {
    this.calls.push(`password:${email}`);
    this.tokens.push(token);
    return this.primary(email);
  }

  codeSignInAvailable() {
    return this.codeSignIn();
  }

  async sendOtp(email: string, token?: string | null) {
    this.calls.push(`send:${email}`);
    this.tokens.push(token);
    return this.nextResult;
  }

  async verifyOtp(email: string, code: string) {
    this.calls.push(`verify:${email}:${code}`);
    return this.primary(email);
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
    this.emit({ id: `parent-${email}`, email });
    return { status: 'ok' };
  }

  async cancelSecondFactor() {
    this.calls.push('mfaCancel');
    this.pendingSecondFactorEmail = null;
    return this.signOut();
  }

  async signOut(before?: () => Promise<void>) {
    await before?.();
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

export class FakePush implements PushClient {
  current: PushPermission;
  answer: PushPermission = 'granted';
  device = 'synthetic-device-token-1';
  forgotten = 0;
  change = () => {};
  tap = () => {};
  constructor(current: PushPermission) {
    this.current = current;
  }
  permission = async () => this.current;
  request = async () => (this.current = this.answer);
  token = async () => ({ token: this.device, platform: 'ios' as const });
  forget = async () => {
    this.forgotten++;
  };
  onChange = (listener: () => void) => {
    this.change = listener;
    return () => {
      this.change = () => {};
    };
  };
  onTap = (listener: () => void) => {
    this.tap = listener;
    return () => {
      this.tap = () => {};
    };
  };
}

/** Renders the whole app on fakes, with its first load finished. */
export async function renderApp<Auth extends AuthService = FakeAuth>(options: {
  auth?: Auth;
  backend?: FakeBackend;
  challenge?: SecurityChallenge;
  language?: Language;
  missingConfig?: string[];
  push?: PushClient;
  openSample?: AppServices['openSample'];
  choice?: ServerChoice;
}) {
  const auth = options.auth ?? (new FakeAuth() as AuthService as Auth);
  const backend = options.backend ?? twoChildren();
  const session = new AppSession(
    auth,
    new ParentApi({
      apiBase: 'https://api.example.test',
      token: () => auth.accessToken(),
      fetch: backend.fetch,
    }),
    options.push,
    options.choice
  );
  await session.start();
  await render(
    <App
      deviceLanguage={options.language ?? 'en'}
      services={{
        auth,
        session,
        challenge: options.challenge ?? new FakeChallenge(),
        missingConfig: options.missingConfig ?? [],
        openSample: options.openSample,
      }}
    />
  );
  return { auth, backend, session };
}

/** The tab bar ignores touches until it has been measured. */
export async function measureTabs() {
  await fireEvent(
    await screen.findByTestId('bottom-navigation-bar-content'),
    'layout',
    { nativeEvent: { layout: { width: 390, height: 80 } } }
  );
}
