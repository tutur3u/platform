import {
  listTransactionExportRows,
  type TransactionExportRow,
} from '@tuturuuu/internal-api/finance';

export type { TransactionExportRow };

/** Income and spending in one currency. Spending is a positive number. */
export type ExportCurrencyTotals = {
  currency: string | null;
  totalIncome: number;
  totalExpense: number;
  netTotal: number;
};

export type ExportSummary = {
  totalTransactions: number;
  transferCount: number;
  /** One entry per currency, because raw amounts of two cannot be added. */
  totals: ExportCurrencyTotals[];
  hasRedactedAmounts: boolean;
};

/** Transfers after everything else, each group in its original order. */
export function separateTransfers(data: TransactionExportRow[]) {
  return {
    flows: data.filter((row) => row.transaction_type !== 'transfer'),
    transfers: data.filter((row) => row.transaction_type === 'transfer'),
  };
}

/**
 * Income and spending of the exported rows. Transfers between wallets are
 * counted but are neither, as on screen. Hidden amounts are left out.
 */
export function calculateExportSummary(
  data: TransactionExportRow[]
): ExportSummary {
  const { flows, transfers } = separateTransfers(data);
  const totals = new Map<string | null, ExportCurrencyTotals>();
  let hasRedactedAmounts = false;

  for (const row of flows) {
    if (row.amount === null) {
      hasRedactedAmounts = true;
      continue;
    }

    const currency = row.currency ?? null;
    const total = totals.get(currency) ?? {
      currency,
      totalIncome: 0,
      totalExpense: 0,
      netTotal: 0,
    };
    if (row.transaction_type === 'income') {
      total.totalIncome += row.amount;
    } else if (row.transaction_type === 'expense') {
      total.totalExpense += Math.abs(row.amount);
    }
    total.netTotal = total.totalIncome - total.totalExpense;
    totals.set(currency, total);
  }

  return {
    totalTransactions: data.length,
    transferCount: transfers.length,
    totals: [...totals.values()].sort((a, b) =>
      (a.currency ?? '').localeCompare(b.currency ?? '')
    ),
    hasRedactedAmounts,
  };
}

/**
 * Fetches paginated transaction data for export
 *
 * @param wsId - Workspace ID
 * @param params - Query parameters for filtering and pagination
 * @returns Object containing transaction data array and total count
 */
export async function getData(
  wsId: string,
  {
    q,
    page = '1',
    pageSize = '10',
    userIds,
    categoryIds,
    walletIds,
    tagIds,
    transactionType,
    start,
    end,
  }: {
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
  }
) {
  return listTransactionExportRows(wsId, {
    q,
    page,
    pageSize,
    userIds,
    categoryIds,
    walletIds,
    tagIds,
    transactionType,
    start,
    end,
  });
}
