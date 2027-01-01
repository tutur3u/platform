import {
  parseBudget,
  parseCategory,
  parseTransaction,
  parseWallet,
} from '../logic/finance/parsers';
import type {
  FinanceBudget,
  FinanceCategory,
  FinanceTransaction,
  FinanceTransactionKind,
  FinanceWallet,
} from '../logic/finance/types';
import {
  asNullableDecimalString,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import { AccountApi, ApiError, failureOf } from './account-api';
import { authorized, type AuthorizedOptions, joinUrl } from './authorized';
import { OfflineError } from './request';

/** What the server writes in place of a description the person may not see. */
export const HIDDEN_TEXT = '[CONFIDENTIAL]';

/** No amount of money is written with more characters. */
const AMOUNT = 100;

export interface WalletRow extends FinanceWallet {
  /** The person sees only the recent transactions of this wallet. */
  readonly limited: boolean;
}

export interface TransactionFilter {
  readonly search: string;
  readonly kind: FinanceTransactionKind;
  readonly walletId: string | null;
  readonly categoryId: string | null;
  /** Both ends belong to the period. */
  readonly start: Date | null;
  readonly end: Date | null;
}

export const EVERYTHING: TransactionFilter = {
  search: '',
  kind: 'all',
  walletId: null,
  categoryId: null,
  start: null,
  end: null,
};

export interface TransactionPage {
  readonly rows: readonly FinanceTransaction[];
  /** Null when there are no older ones. */
  readonly next: string | null;
}

/** Added up by the server over everything that matches, without transfers. */
export interface FlowTotals {
  readonly currency: string;
  readonly income: string;
  /** Without its minus sign. */
  readonly expense: string;
  /** Amounts were converted, are hidden from the person or have no rate. */
  readonly estimated: boolean;
}

export interface FinanceReads {
  wallets(workspaceId: string): Promise<WalletRow[]>;
  categories(workspaceId: string): Promise<FinanceCategory[]>;
  budgets(workspaceId: string): Promise<FinanceBudget[]>;
  transactions(
    workspaceId: string,
    filter: TransactionFilter,
    page: { readonly limit: number; readonly cursor: string | null }
  ): Promise<TransactionPage>;
  totals(workspaceId: string, filter: TransactionFilter): Promise<FlowTotals>;
  /** Null when it is not there, or not for this person. */
  transaction(
    workspaceId: string,
    transactionId: string
  ): Promise<FinanceTransaction | null>;
}

/**
 * Reads a workspace's finances through the routes `apps/mobile` uses. It has no
 * way to change anything. Amounts stay decimal strings, and one that does not
 * arrive is hidden, never zero.
 */
export class FinanceApi implements FinanceReads {
  private asking: Promise<never> | null = null;

  constructor(
    private readonly options: AuthorizedOptions & {
      /** Platform origin, which knows whether the session is still valid. */
      apiBase: string;
      tasksBase: string;
      financeBase: string;
    }
  ) {}

  async wallets(workspaceId: string) {
    const body = await this.get(`${workspace(workspaceId)}/wallets`);
    return parsed(() =>
      rowsOf(body, workspaceId).map((row) => {
        const balance = amountOf(row.balance);
        return {
          ...parseWallet(row),
          balance,
          isBalanceHidden: balance === null || row.is_balance_hidden === true,
          limited: 'viewing_window' in row,
        };
      })
    );
  }

  async categories(workspaceId: string) {
    const body = await this.get(
      `${workspace(workspaceId)}/transactions/categories`
    );
    return parsed(() => rowsOf(body, workspaceId).map(parseCategory));
  }

  async budgets(workspaceId: string) {
    const body = await this.get(
      `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/finance/budgets`
    );
    return parsed(() =>
      rowsOf(body, workspaceId).map((row) => {
        requiredAmount(row.amount);
        requiredAmount(row.spent);
        requiredCurrency(row.currency);
        return parseBudget(row);
      })
    );
  }

  async transactions(
    workspaceId: string,
    filter: TransactionFilter,
    { limit, cursor }: { limit: number; cursor: string | null }
  ): Promise<TransactionPage> {
    const query = queryOf(filter);
    query.set('limit', String(limit));
    if (cursor) query.set('cursor', cursor);
    const body = await this.get(
      `${workspace(workspaceId)}/transactions/infinite?${query.toString()}`
    );
    return parsed(() => {
      if (!isRecord(body)) throw new ApiError('malformed');
      const { hasMore, nextCursor } = body;
      const isLast = hasMore === false;
      // More rows need a new place to go on from.
      if (
        !isLast &&
        (hasMore !== true ||
          typeof nextCursor !== 'string' ||
          !nextCursor ||
          nextCursor === cursor)
      ) {
        throw new ApiError('malformed');
      }
      const rows = rowsOf(body.data, workspaceId).map(transactionOf);
      const { walletId } = filter;
      if (walletId && rows.some((row) => row.walletId !== walletId)) {
        throw new ApiError('malformed');
      }
      return { rows, next: isLast ? null : String(nextCursor) };
    });
  }

  async totals(workspaceId: string, filter: TransactionFilter) {
    const query = queryOf(filter);
    const body = await this.get(
      `${workspace(workspaceId)}/transactions/stats?${query.toString()}`
    );
    return parsed(() => {
      if (!isRecord(body)) throw new ApiError('malformed');
      return {
        currency: requiredCurrency(body.currency),
        income: requiredAmount(body.totalIncome),
        expense: requiredAmount(body.totalExpense).replace(/^-/, ''),
        estimated: body.hasRedactedAmounts !== false,
      };
    });
  }

  async transaction(workspaceId: string, transactionId: string) {
    const body = await this.get(
      `${workspace(workspaceId)}/transactions/${encodeURIComponent(transactionId)}`,
      true
    );
    if (body === null) return null;
    return parsed(() => {
      const row = transactionOf(body);
      const isElsewhere =
        isRecord(body) && body.ws_id != null && body.ws_id !== workspaceId;
      if (row.id !== transactionId || isElsewhere) {
        throw new ApiError('malformed');
      }
      return row;
    });
  }

  private async get(path: string, mayBeGone = false): Promise<unknown> {
    const answer = await authorized(
      this.options,
      joinUrl(this.options.financeBase, path),
      { method: 'GET' }
    ).catch((error: unknown) => {
      throw error instanceof OfflineError ? new ApiError('offline') : error;
    });
    if (!answer) throw new ApiError('signInAgain');
    if (mayBeGone && answer.status === 404) return null;
    if (answer.status === 401) return this.unauthorized();
    const failure = failureOf(answer.status, answer.body);
    if (failure) throw new ApiError(failure);
    return parsed(() => JSON.parse(answer.body) as unknown);
  }

  /**
   * Only the platform decides whether a session ended. It is asked once for
   * reads that fail together.
   */
  private unauthorized(): Promise<never> {
    this.asking ??= new AccountApi(this.options)
      .workspaces()
      .then((): never => {
        throw new ApiError('forbidden');
      })
      .finally(() => {
        this.asking = null;
      });
    return this.asking;
  }
}

const workspace = (id: string) => `/api/workspaces/${encodeURIComponent(id)}`;

/** The list and its totals take the same words, so they cover the same. */
function queryOf(filter: TransactionFilter): URLSearchParams {
  const query = new URLSearchParams();
  const { search, kind, walletId, categoryId, start, end } = filter;
  if (search) query.set('q', search);
  // Transfers are sorted out by the list.
  if (kind === 'income' || kind === 'expense') {
    query.set('transactionType', kind);
  }
  if (walletId) query.set('walletId', walletId);
  if (categoryId) query.set('categoryIds', categoryId);
  if (start) query.set('start', start.toISOString());
  if (end) query.set('end', end.toISOString());
  return query;
}

function parsed<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new ApiError('malformed');
  }
}

function rowsOf(value: unknown, workspaceId: string): JsonRecord[] {
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new ApiError('malformed');
  }
  // A row that names its workspace names this one.
  if (value.some(({ ws_id }) => ws_id != null && ws_id !== workspaceId)) {
    throw new ApiError('malformed');
  }
  return value;
}

function transactionOf(row: unknown): FinanceTransaction {
  if (!isRecord(row)) throw new ApiError('malformed');
  const transaction = parseTransaction(row);
  if (Number.isNaN(Date.parse(transaction.takenAt ?? ''))) {
    throw new ApiError('malformed');
  }
  return { ...transaction, amount: amountOf(row.amount) };
}

/** Null when the server keeps it back. Anything it cannot read is no amount. */
function amountOf(value: unknown): string | null {
  return value === null || value === undefined ? null : requiredAmount(value);
}

function requiredAmount(value: unknown): string {
  const isTooLong = typeof value === 'string' && value.length > AMOUNT;
  const amount = isTooLong ? null : asNullableDecimalString(value);
  if (amount === null) throw new ApiError('malformed');
  return amount;
}

function requiredCurrency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value)) {
    throw new ApiError('malformed');
  }
  return value.toUpperCase();
}
