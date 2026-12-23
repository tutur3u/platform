import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiQuery,
} from '@tuturuuu/internal-api/client';
import type { TuturuuuUserClient } from './platform';
import { FinanceInstrumentsClient } from './platform-finance-instruments';
import {
  type FinancePaginatedResponse,
  withFinancePagination,
} from './platform-finance-pagination';

export interface FinanceBudgetUpsertPayload {
  name: string;
  description?: string | null;
  amount: number;
  period: 'monthly' | 'yearly' | 'custom';
  start_date: string;
  end_date?: string | null;
  alert_threshold?: number | null;
  category_id?: string | null;
  wallet_id?: string | null;
  /** Currency of the limit, set once. The server picks one when left out. */
  currency?: string;
}

export type WalletPayload = Partial<{
  /** Archives (true) or restores (false) the wallet; updates only. */
  archived: boolean;
  id: string;
  name: string;
  balance: number;
  currency: string;
  description: string | null;
  icon: string | null;
  image_src: string | null;
  limit: number | null;
  payment_date: number | null;
  report_opt_in: boolean;
  statement_date: number | null;
  type: 'STANDARD' | 'CREDIT';
}>;

export interface WalletCheckpoint {
  actual_balance: number;
  checked_at: string;
  created_at: string;
  created_by: string | null;
  currency: string;
  current_ledger_balance: number;
  current_variance: number;
  id: string;
  ledger_balance: number;
  note: string | null;
  original_variance: number;
  updated_at: string;
  wallet_id: string;
}

/** A saved checkpoint of a wallet whose balance the member may not see. */
export type SavedWalletCheckpoint =
  | WalletCheckpoint
  | (Omit<
      WalletCheckpoint,
      | 'current_ledger_balance'
      | 'current_variance'
      | 'ledger_balance'
      | 'original_variance'
    > & {
      current_ledger_balance: null;
      current_variance: null;
      is_balance_hidden: true;
      ledger_balance: null;
      original_variance: null;
    });

export interface WalletCheckpointInterval {
  actual_delta: number;
  end_actual_balance: number;
  end_checked_at: string;
  end_checkpoint_id: string;
  interval_variance: number;
  is_clean: boolean;
  ledger_delta: number;
  start_actual_balance: number;
  start_checked_at: string;
  start_checkpoint_id: string;
  transaction_count: number;
}

export interface WalletCheckpointListResponse {
  data: WalletCheckpoint[];
  intervals: WalletCheckpointInterval[];
  /** The wallet has amounts the member may not see, so nothing is listed. */
  is_balance_hidden?: true;
  latest: WalletCheckpoint | null;
}

export interface WalletCheckpointPayload {
  actual_balance: number;
  checked_at?: string;
  note?: string | null;
}

export interface WalletCheckpointBatchPayload {
  checked_at?: string;
  entries: Array<{
    actual_balance: number;
    note?: string | null;
    wallet_id: string;
  }>;
}

export interface WalletCheckpointCurrencyTotal {
  actual_total: number;
  checkpoint_count: number;
  currency: string;
  ledger_total: number;
  variance_total: number;
}

export interface WalletCheckpointSummaryWallet {
  /** Null when `is_balance_hidden`. */
  balance: number | null;
  currency: string;
  icon: string | null;
  id: string;
  image_src: string | null;
  is_balance_hidden?: true;
  name: string | null;
  type: string | null;
}

export interface WalletCheckpointSummaryResponse {
  latest_checkpoints: WalletCheckpoint[];
  totals_by_currency: WalletCheckpointCurrencyTotal[];
  wallets: WalletCheckpointSummaryWallet[];
}

export interface TransactionPayload {
  description?: string;
  amount?: number;
  origin_wallet_id?: string;
  category_id?: string;
  taken_at?: string | Date;
  report_opt_in?: boolean;
  tag_ids?: string[];
  is_amount_confidential?: boolean;
  is_description_confidential?: boolean;
  is_category_confidential?: boolean;
}

export interface TransactionCategoryPayload {
  name?: string;
  description?: string | null;
  is_expense?: boolean;
  icon?: string | null;
  color?: string | null;
}

export interface FinanceTagPayload {
  name?: string;
  color?: string;
  description?: string | null;
}

export interface FinanceTransferPayload {
  origin_wallet_id: string;
  destination_wallet_id: string;
  amount: number;
  destination_amount?: number;
  description?: string;
  taken_at: string | Date;
  report_opt_in?: boolean;
  tag_ids?: string[];
}

export interface FinanceTransferUpdatePayload extends FinanceTransferPayload {
  origin_transaction_id: string;
  destination_transaction_id: string;
}

export type FinanceTransferMigratePayload = FinanceTransferUpdatePayload;

export interface FinanceTransferResponse {
  message: string;
  from_transaction_id?: string;
  to_transaction_id?: string;
}

export interface RecurringTransactionPayload {
  name: string;
  description?: string | null;
  amount: number;
  wallet_id: string;
  category_id?: string | null;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  start_date: string;
  end_date?: string | null;
}

export type ListTransactionsQuery = {
  includeCount?: boolean | string;
  page?: string | number;
  itemsPerPage?: string | number;
};

export type TransactionExportQuery = {
  q?: string;
  page?: string;
  pageSize?: string;
  userIds?: string | string[];
  categoryIds?: string | string[];
  walletIds?: string | string[];
  tagIds?: string | string[];
  transactionType?: 'income' | 'expense';
  start?: string;
  end?: string;
};

function normalizeFinanceQuery(query?: Record<string, unknown>) {
  if (!query) return undefined;

  return Object.fromEntries(
    Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        Array.isArray(value)
          ? value.join(',')
          : (value as InternalApiQuery[string]),
      ])
  );
}

function appendFinanceArrayParam(
  searchParams: URLSearchParams,
  key: string,
  value?: string | string[]
) {
  if (!value) return;
  const values = Array.isArray(value) ? value : [value];

  for (const entry of values) {
    if (entry) searchParams.append(key, entry);
  }
}

function buildTransactionExportQuery(query: TransactionExportQuery) {
  const searchParams = new URLSearchParams();

  if (query.q) searchParams.set('q', query.q);
  if (query.page) searchParams.set('page', query.page);
  if (query.pageSize) searchParams.set('pageSize', query.pageSize);
  if (query.transactionType) {
    searchParams.set('transactionType', query.transactionType);
  }
  if (query.start) searchParams.set('start', query.start);
  if (query.end) searchParams.set('end', query.end);

  appendFinanceArrayParam(searchParams, 'userIds', query.userIds);
  appendFinanceArrayParam(searchParams, 'categoryIds', query.categoryIds);
  appendFinanceArrayParam(searchParams, 'walletIds', query.walletIds);
  appendFinanceArrayParam(searchParams, 'tagIds', query.tagIds);

  const queryString = searchParams.toString();
  return queryString ? `?${queryString}` : '';
}

export class FinanceClient {
  readonly instruments: FinanceInstrumentsClient;

  constructor(private readonly client: TuturuuuUserClient) {
    this.instruments = new FinanceInstrumentsClient(client);
  }

  private api<T>(
    path: string,
    init: {
      body?: unknown;
      method?: string;
      query?: InternalApiQuery;
    } = {}
  ) {
    const apiClient = getInternalApiClient(
      this.client.getFinanceClientOptions()
    );
    return apiClient.json<T>(path, {
      method: init.method,
      query: init.query,
      ...(init.body === undefined
        ? {}
        : {
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(init.body),
          }),
      cache: 'no-store',
    });
  }

  createBudget(workspaceId: string, payload: FinanceBudgetUpsertPayload) {
    return this.api<unknown>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/budgets`,
      { body: payload, method: 'POST' }
    );
  }

  createRecurringTransaction(
    workspaceId: string,
    payload: RecurringTransactionPayload
  ) {
    return this.api<unknown>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/recurring-transactions`,
      { body: payload, method: 'POST' }
    );
  }

  createTransaction(workspaceId: string, payload: TransactionPayload) {
    return this.api<{ message: string; transaction_id: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions`,
      { body: payload, method: 'POST' }
    );
  }

  createTransactionCategory(
    workspaceId: string,
    payload: TransactionCategoryPayload
  ) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/categories`,
      { body: payload, method: 'POST' }
    );
  }

  createTag(workspaceId: string, payload: FinanceTagPayload) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/tags`,
      { body: payload, method: 'POST' }
    );
  }

  createTransfer(workspaceId: string, payload: FinanceTransferPayload) {
    return this.api<FinanceTransferResponse>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transfers`,
      { body: payload, method: 'POST' }
    );
  }

  createWallet(workspaceId: string, payload: WalletPayload) {
    return this.api<{ message: string }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/wallets`,
      { body: payload, method: 'POST' }
    );
  }

  createWalletCheckpoint(
    workspaceId: string,
    walletId: string,
    payload: WalletCheckpointPayload
  ) {
    return this.api<SavedWalletCheckpoint>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}/checkpoints`,
      { body: payload, method: 'POST' }
    );
  }

  createWalletCheckpointBatch(
    workspaceId: string,
    payload: WalletCheckpointBatchPayload
  ) {
    return this.api<{
      data: SavedWalletCheckpoint[];
      totals_by_currency: WalletCheckpointCurrencyTotal[];
    }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/checkpoints`,
      { body: payload, method: 'POST' }
    );
  }

  deleteBudget(workspaceId: string, budgetId: string) {
    return this.api<{ success: true }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/budgets/${encodePathSegment(budgetId)}`,
      { method: 'DELETE' }
    );
  }

  deleteRecurringTransaction(
    workspaceId: string,
    recurringTransactionId: string
  ) {
    return this.api<{ success: true }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/recurring-transactions/${encodePathSegment(recurringTransactionId)}`,
      { method: 'DELETE' }
    );
  }

  deleteTransaction(workspaceId: string, transactionId: string) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/${encodePathSegment(transactionId)}`,
      { method: 'DELETE' }
    );
  }

  deleteTransactionCategory(workspaceId: string, categoryId: string) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/categories/${encodePathSegment(categoryId)}`,
      { method: 'DELETE' }
    );
  }

  deleteTag(workspaceId: string, tagId: string) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/tags/${encodePathSegment(tagId)}`,
      { method: 'DELETE' }
    );
  }

  deleteWallet(workspaceId: string, walletId: string) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}`,
      { method: 'DELETE' }
    );
  }

  deleteWalletCheckpoint(
    workspaceId: string,
    walletId: string,
    checkpointId: string
  ) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}/checkpoints/${encodePathSegment(checkpointId)}`,
      { method: 'DELETE' }
    );
  }

  getBudgetStatus(workspaceId: string) {
    return this.api<unknown[]>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/budgets/status`
    );
  }

  getCategoryBreakdown(workspaceId: string, query?: InternalApiQuery) {
    return this.api<unknown[]>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/category-breakdown`,
      { query }
    );
  }

  getSpendingTrends(workspaceId: string, query?: InternalApiQuery) {
    return this.api<Array<{ date: string; amount: number }>>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/spending-trends`,
      { query }
    );
  }

  getTransaction(workspaceId: string, transactionId: string) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/${encodePathSegment(transactionId)}`
    );
  }

  getTransactionCategory(workspaceId: string, categoryId: string) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/categories/${encodePathSegment(categoryId)}`
    );
  }

  getTag(workspaceId: string, tagId: string) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/tags/${encodePathSegment(tagId)}`
    );
  }

  getTransactionStats(workspaceId: string, query?: InternalApiQuery) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/stats`,
      { query }
    );
  }

  getWallet(workspaceId: string, walletId: string) {
    return this.api<unknown>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}`
    );
  }

  async getWalletCheckpoint(
    workspaceId: string,
    walletId: string,
    checkpointId: string
  ) {
    const checkpoints = await this.listWalletCheckpoints(workspaceId, walletId);
    const checkpoint = checkpoints.data.find(
      (entry) => entry.id === checkpointId
    );

    if (!checkpoint) {
      throw new Error(`Wallet checkpoint not found: ${checkpointId}`);
    }

    return checkpoint;
  }

  getWalletCheckpointSummary(workspaceId: string) {
    return this.api<WalletCheckpointSummaryResponse>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/checkpoints`
    );
  }

  listBudgets(workspaceId: string) {
    return this.api<unknown[]>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/budgets`
    );
  }

  listRecurringTransactions(workspaceId: string) {
    return this.api<{ recurringTransactions?: unknown[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/recurring-transactions`
    ).then((payload) => payload.recurringTransactions ?? []);
  }

  listTransactionCategories(workspaceId: string) {
    return this.api<unknown[]>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/categories`
    );
  }

  listTags(workspaceId: string) {
    return this.api<unknown[]>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/tags`
    );
  }

  listTransactionExportRows(
    workspaceId: string,
    query: TransactionExportQuery = {}
  ) {
    return this.api<{ data: unknown[]; count: number }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/export${buildTransactionExportQuery(query)}`
    ).then((payload) =>
      withFinancePagination(payload, {
        page: query.page,
        pageSize: query.pageSize,
      })
    );
  }

  listTransactions(workspaceId: string, query: ListTransactionsQuery = {}) {
    return this.api<unknown[] | FinancePaginatedResponse>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions`,
      { query: normalizeFinanceQuery(query) }
    );
  }

  listUpcomingRecurringTransactions(
    workspaceId: string,
    query?: { daysAhead?: number }
  ) {
    return this.api<{ upcomingTransactions?: unknown[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/recurring-transactions/upcoming`,
      { query }
    ).then((payload) => payload.upcomingTransactions ?? []);
  }

  listWallets(workspaceId: string) {
    return this.api<unknown[]>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/wallets`
    );
  }

  listWalletCheckpoints(
    workspaceId: string,
    walletId: string,
    query?: { limit?: number }
  ) {
    return this.api<WalletCheckpointListResponse>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}/checkpoints`,
      { query: normalizeFinanceQuery(query) }
    );
  }

  updateBudget(
    workspaceId: string,
    budgetId: string,
    payload: FinanceBudgetUpsertPayload
  ) {
    return this.api<unknown>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/budgets/${encodePathSegment(budgetId)}`,
      { body: payload, method: 'PATCH' }
    );
  }

  updateRecurringTransaction(
    workspaceId: string,
    recurringTransactionId: string,
    payload: RecurringTransactionPayload
  ) {
    return this.api<unknown>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/recurring-transactions/${encodePathSegment(recurringTransactionId)}`,
      { body: payload, method: 'PUT' }
    );
  }

  updateTransaction(
    workspaceId: string,
    transactionId: string,
    payload: TransactionPayload
  ) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/${encodePathSegment(transactionId)}`,
      { body: payload, method: 'PUT' }
    );
  }

  updateTransactionCategory(
    workspaceId: string,
    categoryId: string,
    payload: TransactionCategoryPayload
  ) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/categories/${encodePathSegment(categoryId)}`,
      { body: payload, method: 'PUT' }
    );
  }

  updateTag(workspaceId: string, tagId: string, payload: FinanceTagPayload) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/tags/${encodePathSegment(tagId)}`,
      { body: payload, method: 'PUT' }
    );
  }

  updateTransfer(workspaceId: string, payload: FinanceTransferUpdatePayload) {
    return this.api<FinanceTransferResponse>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transfers`,
      { body: payload, method: 'PUT' }
    );
  }

  migrateTransfer(workspaceId: string, payload: FinanceTransferMigratePayload) {
    return this.api<FinanceTransferResponse>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/transfers`,
      { body: payload, method: 'PATCH' }
    );
  }

  updateWallet(workspaceId: string, walletId: string, payload: WalletPayload) {
    return this.api<{ message: string }>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}`,
      { body: payload, method: 'PUT' }
    );
  }

  updateWalletCheckpoint(
    workspaceId: string,
    walletId: string,
    checkpointId: string,
    payload: Partial<WalletCheckpointPayload>
  ) {
    return this.api<SavedWalletCheckpoint>(
      `/api/workspaces/${encodePathSegment(workspaceId)}/wallets/${encodePathSegment(walletId)}/checkpoints/${encodePathSegment(checkpointId)}`,
      { body: payload, method: 'PATCH' }
    );
  }
}
