import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  type InternalApiQuery,
  withFinanceApiBaseUrl,
} from './client';
import type { FinanceTransactionStats } from './finance-chart-types';

export type TransactionStatsQuery = {
  categoryIds?: string[];
  end?: string | null;
  q?: string;
  start?: string | null;
  tagIds?: string[];
  transactionType?: string | null;
  userIds?: string[];
  walletId?: string;
  walletIds?: string[];
};

export async function getCategoryBreakdown(
  workspaceId: string,
  query?: InternalApiQuery,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withFinanceApiBaseUrl(options));
  return client.json<unknown[]>(
    `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/category-breakdown`,
    {
      query,
      cache: 'no-store',
    }
  );
}

export async function getSpendingTrends(
  workspaceId: string,
  query?: InternalApiQuery,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withFinanceApiBaseUrl(options));
  return client.json<Array<{ date: string; amount: number }>>(
    `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/spending-trends`,
    {
      query,
      cache: 'no-store',
    }
  );
}

export async function getTransactionStats(
  workspaceId: string,
  query: TransactionStatsQuery = {},
  options?: InternalApiClientOptions
) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry) search.append(key, entry);
    }
  }

  const client = getInternalApiClient(withFinanceApiBaseUrl(options));
  return client.json<FinanceTransactionStats>(
    `/api/workspaces/${encodePathSegment(workspaceId)}/transactions/stats?${search}`,
    { cache: 'no-store' }
  );
}
