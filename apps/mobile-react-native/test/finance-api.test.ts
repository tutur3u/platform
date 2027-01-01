import { EVERYTHING, FinanceApi } from '../src/data/finance-api';
import { json } from './fakes';
import {
  bases,
  FINANCE,
  type FinanceRoute,
  FinanceServer,
  offline,
  pageJson,
  statsJson,
  transactionJson,
  walletJson,
} from './finance-server';

let server: FinanceServer;
let api: FinanceApi;
const first = { limit: 50, cursor: null };

beforeEach(() => {
  server = new FinanceServer();
  api = new FinanceApi({
    ...bases,
    token: async () => 'token-1',
    fetch: server.fetch,
  });
});

const reads: [FinanceRoute, () => Promise<unknown>][] = [
  ['wallets', () => api.wallets('team')],
  ['transactions/categories', () => api.categories('team')],
  ['finance/budgets', () => api.budgets('team')],
  ['transactions/infinite', () => api.transactions('team', EVERYTHING, first)],
  ['transactions/stats', () => api.totals('team', EVERYTHING)],
  ['transactions/one', () => api.transaction('team', 'x-1')],
];

test('only reads, from the finance server, as the signed-in person', async () => {
  for (const [, read] of reads) await read();
  expect(server.requests.map(({ url }) => url.split('?')[0])).toEqual([
    `${FINANCE}/api/workspaces/team/wallets`,
    `${FINANCE}/api/workspaces/team/transactions/categories`,
    `${FINANCE}/api/v1/workspaces/team/finance/budgets`,
    `${FINANCE}/api/workspaces/team/transactions/infinite`,
    `${FINANCE}/api/workspaces/team/transactions/stats`,
    `${FINANCE}/api/workspaces/team/transactions/x-1`,
  ]);
  for (const { init } of server.requests) {
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).get('authorization')).toBe(
      'Bearer token-1'
    );
  }
});

test('a list and its totals ask for the same thing', async () => {
  const filter = {
    search: 'a & b',
    kind: 'expense',
    walletId: 'w-1',
    categoryId: 'c-1',
    start: new Date('2026-01-01T00:00:00Z'),
    end: new Date('2026-01-31T23:59:59.999Z'),
  } as const;
  await api.transactions('team', filter, { limit: 50, cursor: 'next' });
  await api.totals('team', filter);
  const [list, totals] = server.requests.map(({ query }) =>
    Object.fromEntries(query)
  );
  expect(totals).toEqual({
    q: 'a & b',
    transactionType: 'expense',
    walletId: 'w-1',
    categoryIds: 'c-1',
    start: '2026-01-01T00:00:00.000Z',
    end: '2026-01-31T23:59:59.999Z',
  });
  expect(list).toEqual({ ...totals, limit: '50', cursor: 'next' });
});

test('amounts keep every digit', async () => {
  server.answers.wallets = () =>
    json([walletJson('w-1', { balance: '90071992547409931.10' })]);
  const [wallet] = await api.wallets('team');
  expect(wallet?.balance).toMatch(/^90071992547409931\.10?$/);
});

test.each([
  ['said to be hidden', { balance: null, is_balance_hidden: true }],
  ['left out', { balance: undefined }],
])('a balance that is %s is hidden, not zero', async (_, extra) => {
  server.answers.wallets = () => json([walletJson('w-1', extra)]);
  expect(await api.wallets('team')).toMatchObject([
    { balance: null, isBalanceHidden: true },
  ]);
});

test('totals say when they leave something out', async () => {
  expect(await api.totals('team', EVERYTHING)).toMatchObject({
    currency: 'USD',
    income: '100',
    expense: expect.stringMatching(/^40\.10?$/),
    estimated: false,
  });
  server.answers['transactions/stats'] = () =>
    json(statsJson({ hasRedactedAmounts: undefined }));
  expect(await api.totals('team', EVERYTHING)).toMatchObject({
    estimated: true,
  });
});

const page = (extra: object) => () => json({ ...pageJson([]), ...extra });
const list = () => api.transactions('team', EVERYTHING, first);
test.each<[string, FinanceRoute, () => ReturnType<typeof json>, () => unknown]>(
  [
    [
      'a balance that is no number',
      'wallets',
      () => json([walletJson('w-1', { balance: 'much' })]),
      () => api.wallets('team'),
    ],
    [
      'a balance that is too long',
      'wallets',
      () => json([walletJson('w-1', { balance: '1'.repeat(101) })]),
      () => api.wallets('team'),
    ],
    [
      "another workspace's wallet",
      'wallets',
      () => json([walletJson('w-1', { ws_id: 'other' })]),
      () => api.wallets('team'),
    ],
    ['no list', 'wallets', () => json({}), () => api.wallets('team')],
    [
      'totals without a currency',
      'transactions/stats',
      () => json(statsJson({ currency: null })),
      () => api.totals('team', EVERYTHING),
    ],
    [
      'totals without an amount',
      'transactions/stats',
      () => json(statsJson({ totalIncome: null })),
      () => api.totals('team', EVERYTHING),
    ],
    [
      'more rows without a way to them',
      'transactions/infinite',
      page({ hasMore: true }),
      list,
    ],
    [
      'no word about more rows',
      'transactions/infinite',
      page({ hasMore: undefined }),
      list,
    ],
    [
      'the same place again',
      'transactions/infinite',
      page({ hasMore: true, nextCursor: 'same' }),
      () => api.transactions('team', EVERYTHING, { limit: 50, cursor: 'same' }),
    ],
    [
      "another wallet's transaction",
      'transactions/infinite',
      () => json(pageJson([transactionJson('x-1', { wallet_id: 'w-2' })])),
      () => api.transactions('team', { ...EVERYTHING, walletId: 'w-1' }, first),
    ],
    [
      'another transaction',
      'transactions/one',
      () => json(transactionJson('x-2')),
      () => api.transaction('team', 'x-1'),
    ],
    [
      "another workspace's transaction",
      'transactions/one',
      () => json(transactionJson('x-1', { ws_id: 'other' })),
      () => api.transaction('team', 'x-1'),
    ],
  ]
)('%s is not shown as an answer', async (_, route, answer, read) => {
  server.answers[route] = answer;
  await expect(read()).rejects.toMatchObject({ failure: 'malformed' });
});

test.each([
  ['forbidden', () => json({}, 403)],
  ['signInAgain', () => json({ code: 'MFA_REQUIRED' }, 403)],
  ['rateLimited', () => json({}, 429)],
  ['unavailable', () => json({}, 500)],
  ['offline', offline],
])('a refusal is told as %s on every read', async (failure, answer) => {
  for (const [route, read] of reads) {
    server.answers[route] = answer;
    await expect(read()).rejects.toMatchObject({ failure });
  }
});

test('a transaction that is not there is no failure', async () => {
  server.answers['transactions/one'] = () => json({}, 404);
  expect(await api.transaction('team', 'x-1')).toBeNull();
});

test.each([
  ['forbidden', 'the session is valid', () => json([])],
  ['signInAgain', 'it ended', () => json({}, 401)],
  [
    'signInAgain',
    'it needs its second step',
    () => json({ code: 'MFA_REQUIRED' }, 403),
  ],
  ['unavailable', 'nobody can tell', () => json({}, 500)],
  ['offline', 'there is no answer', offline],
])('a 401 is told as %s when %s', async (failure, _, session) => {
  server.answers.session = session;
  for (const [route, read] of reads) {
    server.answers[route] = () => json({}, 401);
    await expect(read()).rejects.toMatchObject({ failure });
  }
});

test('reads that fail together ask about the session once', async () => {
  for (const [route] of reads) server.answers[route] = () => json({}, 401);
  const failed = await Promise.allSettled(reads.map(([, read]) => read()));
  expect(failed.every(({ status }) => status === 'rejected')).toBe(true);
  expect(server.asked('session').map(({ url }) => url)).toEqual([
    'https://platform.example.test/api/v1/workspaces',
  ]);
});
