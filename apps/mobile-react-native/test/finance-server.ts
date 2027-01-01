// Synthetic fixtures only. No real people, wallets or amounts.
import { OfflineError } from '../src/data/request';
import {
  type FakeResponse,
  headersOf,
  json,
  WORKSPACES_PATH,
  workspaceJson,
} from './fakes';

export const FINANCE = 'https://finance.example.test';
/** Where the reads of finance go, and who is asked about the session. */
export const bases = {
  apiBase: 'https://platform.example.test',
  tasksBase: 'https://tasks.example.test',
  financeBase: `${FINANCE}/`,
};

export const walletJson = (id: string, extra: object = {}) => ({
  id,
  name: `Wallet ${id}`,
  type: 'STANDARD',
  currency: 'USD',
  balance: '10.5',
  limit: null,
  archived_at: null,
  ws_id: 'team',
  ...extra,
});

export const transactionJson = (id: string, extra: object = {}) => ({
  id,
  amount: '-3.25',
  description: `Note ${id}`,
  category_id: 'c-1',
  category: 'Food',
  wallet_id: 'w-1',
  wallet: 'Wallet w-1',
  wallet_currency: 'USD',
  taken_at: '2026-01-15T12:00:00Z',
  report_opt_in: true,
  tags: [],
  transfer: null,
  ...extra,
});

export const pageJson = (rows: object[], nextCursor: string | null = null) => ({
  data: rows,
  hasMore: nextCursor !== null,
  nextCursor,
});

export const statsJson = (extra: object = {}) => ({
  currency: 'USD',
  totalIncome: '100',
  totalExpense: '-40.10',
  hasRedactedAmounts: false,
  ...extra,
});

export type FinanceRoute =
  | 'wallets'
  | 'transactions/infinite'
  | 'transactions/stats'
  | 'transactions/categories'
  | 'finance/budgets'
  | 'transactions/one'
  /** The platform's answer about the session. */
  | 'session';

type Answer = (
  query: URLSearchParams,
  id: string
) => FakeResponse | Promise<FakeResponse>;

export const offline = (): FakeResponse => {
  throw new OfflineError();
};

const usual: Record<FinanceRoute, Answer> = {
  wallets: () => json([walletJson('w-1')]),
  'transactions/infinite': () => json(pageJson([transactionJson('x-1')])),
  'transactions/stats': () => json(statsJson()),
  'transactions/categories': () =>
    json([{ id: 'c-1', name: 'Food', is_expense: true, ws_id: 'team' }]),
  'finance/budgets': () => json([]),
  session: () => json([workspaceJson('mine')]),
  'transactions/one': (_, id) => json(transactionJson(id)),
};

/** One workspace's finances; a test replaces the answers it is about. */
export class FinanceServer {
  readonly requests: {
    url: string;
    route: FinanceRoute;
    query: URLSearchParams;
    init: RequestInit;
  }[] = [];

  readonly answers: Record<FinanceRoute, Answer>;

  constructor(answers: Partial<Record<FinanceRoute, Answer>> = {}) {
    this.answers = { ...usual, ...answers };
  }

  readonly fetch = async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace(/^\/api\/(v1\/)?workspaces\/[^/]+\//, '');
    const route = (
      pathname === WORKSPACES_PATH
        ? 'session'
        : path in this.answers
          ? path
          : 'transactions/one'
    ) as FinanceRoute;
    this.requests.push({ url, route, query: searchParams, init });
    const answer = await this.answers[route](
      searchParams,
      path.replace('transactions/', '')
    );
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  asked(route: FinanceRoute) {
    return this.requests.filter((request) => request.route === route);
  }
}
