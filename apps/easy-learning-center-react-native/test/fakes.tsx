// Synthetic fixtures only. No real people, IDs or accounts.
import { render } from '@testing-library/react-native';
import type {
  AuthResult,
  AuthService,
  ParentUser,
} from '../src/auth/auth-service';
import type { SecurityChallenge } from '../src/auth/security-check';
import { CHILDREN_PATH, NOTICES_PATH, ParentApi } from '../src/data/parent-api';
import type { Fetch } from '../src/data/request';
import type { Language } from '../src/l10n/strings';
import type { PushClient } from '../src/push/push-client';
import { AppSession } from '../src/state/app-session';
import { App } from '../src/ui/app';

export const childA = '00000000-0000-4000-8000-000000000001';
export const childB = '00000000-0000-4000-8000-000000000011';
export const parent: ParentUser = {
  id: 'parent-1',
  email: 'parent@example.test',
};

export const invoiceId = '00000000-0000-4000-8000-000000000003';
export const gradeId = '00000000-0000-4000-8000-000000000002';

const nameOf = (id: string) => (id === childA ? 'Sam' : 'Lee');

export const childrenJson = (ids = [childA, childB]) => ({
  children: ids.map((id) => ({ id, name: nameOf(id) })),
});

export function detailJson(id: string, { empty = false } = {}) {
  const results = [
    {
      id: gradeId,
      title: id === childA ? 'Reading' : 'Speaking',
      result: 'Completed' as string | null,
      grade: '8/10' as string | null,
      feedback: 'Good progress.' as string | null,
      publishedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000004',
      title: 'Writing',
      result: null,
      grade: null,
      feedback: null,
      publishedAt: '2025-12-01T00:00:00+07:00',
    },
  ];
  const invoices = [
    {
      id: invoiceId,
      amount: '150000',
      paidAmount: '50000',
      currency: 'VND',
      publishedAt: '2026-01-02T00:00:00Z',
    },
  ];
  return {
    child: { id, name: nameOf(id) },
    results: empty ? [] : results,
    invoices: empty ? [] : invoices,
  };
}

export const reportId = '00000000-0000-4000-8000-000000000021';
export const olderReportId = '00000000-0000-4000-8000-000000000022';

export function reportsJson(id: string, { empty = false } = {}) {
  const report = {
    id: reportId,
    title: 'December report',
    className: id === childA ? 'Reading' : 'Speaking',
    periodStart: '2025-12-01',
    periodEnd: '2025-12-31',
    summary: 'Reads with confidence.' as string | null,
    score: '85' as string | null,
    feedback: 'Keep practising aloud.' as string | null,
    publishedAt: '2026-01-01T00:00:00Z',
    attendance: { present: 1, late: 1, absent: 1 } as object | null,
  };
  const older = {
    ...report,
    id: olderReportId,
    title: 'November report',
    periodStart: '2025-11-01',
    periodEnd: '2025-11-30',
    score: '80',
    attendance: { present: 4, late: 0, absent: 0 },
  };
  return {
    child: { id, name: nameOf(id) },
    reports: empty ? [] : [report, older],
  };
}

export const lessonJson = (change: object = {}) => ({
  date: '2025-12-03',
  title: 'Unit 2' as string | null,
  summary: null as string | null,
  status: 'PRESENT' as string | null,
  feedback: null as string | null,
  homework: [] as object[],
  homeworkCompleted: null as boolean | null,
  ...change,
});

export const recordsJson = () => ({
  lessons: [
    lessonJson({
      date: '2025-12-17',
      title: 'Unit 3 · Animals',
      summary: 'Read a story about a farm.',
      status: 'LATE',
      feedback: 'Asked good questions.',
      homework: [
        {
          title: 'Workbook page 12',
          description: 'Exercises 1 to 4.',
          completed: true,
          score: '8',
          maxScore: '10',
        },
        {
          title: 'Spelling list',
          description: null,
          completed: false,
          score: null,
          maxScore: null,
        },
      ],
      homeworkCompleted: false,
    }),
    lessonJson({
      date: '2025-12-10',
      title: null,
      status: 'ABSENT',
      homeworkCompleted: true,
    }),
    lessonJson(),
  ],
  marks: [
    {
      kind: 'test',
      name: 'Mid-term',
      value: '9',
      unit: '/10',
      date: '2025-12-17',
      feedback: 'Careful with spelling.' as string | null,
    },
  ] as object[] | null,
});

export function reportJson(
  id: string,
  change: object = {},
  records: object | null = recordsJson()
) {
  const { child, reports } = reportsJson(id);
  return { child, report: { ...reports[0], ...change, records } };
}

/** What the partly paid invoice in `detailJson` is for. */
export function invoiceJson(id: string, change: object = {}) {
  const { child, invoices } = detailJson(id);
  return {
    child,
    invoice: {
      ...invoices[0],
      reference: '00000000-0000-4000-8000-000000000033',
      description: 'January tuition' as string | null,
      issuedAt: '2026-01-01T20:00:00Z',
      paidAt: null as string | null,
      months: ['2026-01-01', '2026-02-01'],
      classes: ['Reading'],
      lines: [
        {
          name: 'Tuition' as string | null,
          unit: 'month' as string | null,
          quantity: '2',
          price: '80000',
          total: '160000',
        },
      ],
      discount: '10000.5',
      rounding: '0.5',
      center: {
        name: 'EASY' as string | null,
        address: '1 Sample Street' as string | null,
        phone: null as string | null,
      },
      ...change,
    },
  };
}

export const noticeIds = {
  report: '00000000-0000-4000-8000-000000000041',
  grade: '00000000-0000-4000-8000-000000000042',
  invoice: '00000000-0000-4000-8000-000000000043',
  announcement: '00000000-0000-4000-8000-000000000044',
};

export function noticesJson() {
  const item = {
    createdAt: '2026-01-02T00:00:00Z',
    read: false,
    updated: false,
    childId: childA,
    childName: 'Sam',
    count: 1,
    title: null as string | null,
    amount: null as string | null,
    currency: null as string | null,
  };
  return {
    notices: [
      {
        id: noticeIds.announcement,
        createdAt: '2026-01-03T00:00:00Z',
        read: false,
        kind: 'announcement',
        title: 'Holiday',
        body: 'The center is closed on Friday.',
      },
      {
        ...item,
        id: noticeIds.report,
        kind: 'report',
        itemId: reportId,
        title: 'December report',
      },
      {
        ...item,
        id: noticeIds.grade,
        kind: 'grade',
        updated: true,
        count: 2,
        itemId: null,
      },
      {
        ...item,
        id: noticeIds.invoice,
        read: true,
        kind: 'invoice',
        itemId: invoiceId,
        amount: '150000',
        currency: 'VND',
      },
    ] as object[],
  };
}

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

  constructor(readonly routes: Record<string, Route>) {}

  readonly fetch: Fetch = async (url, init) => {
    const path = url.replace(/^https:\/\/[^/]+/, '');
    this.requests.push({ path, url, init });
    const answer = this.routes[path]?.() ?? status(404);
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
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

/** Renders the whole app on fakes, with its first load finished. */
export async function renderApp(options: {
  auth?: FakeAuth;
  backend?: FakeBackend;
  challenge?: SecurityChallenge;
  language?: Language;
  missingConfig?: string[];
  push?: PushClient;
}) {
  const auth = options.auth ?? new FakeAuth();
  const backend = options.backend ?? twoChildren();
  const session = new AppSession(
    auth,
    new ParentApi({
      apiBase: 'https://api.example.test',
      token: () => auth.accessToken(),
      fetch: backend.fetch,
    }),
    options.push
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
      }}
    />
  );
  return { auth, backend, session };
}
