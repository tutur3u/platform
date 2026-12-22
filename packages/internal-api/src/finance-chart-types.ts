import type { FinanceReport } from './finance-report';
import type {
  InventoryFinanceCurrencyAmount,
  InventoryFinanceReconciliationSummary,
} from './finance-reconciliation';

export type FinanceChartRangeQuery = {
  endDate?: string | null;
  includeConfidential?: boolean;
  startDate?: string | null;
};

export interface FinanceTransactionStats {
  /** Currency of the totals. Absent while the database cannot name it. */
  currency?: string;
  hasRedactedAmounts: boolean;
  netTotal: number;
  totalExpense: number;
  totalIncome: number;
  totalTransactions: number;
}

export type FinanceOverviewMetricsView = 'date' | 'month' | 'year';

export type FinanceOverviewMetricsQuery = FinanceChartRangeQuery & {
  view?: FinanceOverviewMetricsView;
  reportCurrency?: string;
  includeOneOff?: boolean;
  beforeAt?: string;
  beforeId?: string;
};

export interface FinanceOverviewMetrics {
  report?: FinanceReport | null;
  categoryCount: number;
  invoiceCount: number;
  inventoryPending: InventoryFinanceCurrencyAmount[];
  inventoryReconciliation: InventoryFinanceReconciliationSummary;
  latestTransactionAt: string | null;
  netTotal: number;
  recentExpenseCount: number;
  recentIncomeCount: number;
  recentNetTotal: number;
  recentTotalExpense: number;
  recentTotalIncome: number;
  recentTransactionCount: number;
  totalExpense: number;
  totalIncome: number;
  transactionCount: number;
  walletCount: number;
}

export type FinanceIncomeExpenseSummaryInterval = 'daily' | 'monthly';

export type FinanceIncomeExpenseSummaryQuery = FinanceChartRangeQuery & {
  interval: FinanceIncomeExpenseSummaryInterval;
  /** The viewer's IANA time zone, for workspaces without one of their own. */
  timezone?: string;
};

export type FinanceBalanceAtDateQuery = {
  date: string;
  includeConfidential?: boolean;
};

export type FinanceChartInterval = 'daily' | 'weekly' | 'monthly' | 'yearly';

export type FinanceChartTransactionType = 'expense' | 'income' | 'all';

export type FinanceCategoryBreakdownQuery = FinanceChartRangeQuery & {
  anchorToLatest?: boolean;
  interval?: FinanceChartInterval;
  timezone?: string;
  transactionType?: FinanceChartTransactionType;
};

export interface FinanceDailyIncomeExpensePoint {
  day: string;
  total_expense: number;
  total_income: number;
}

export interface FinanceMonthlyIncomeExpensePoint {
  month: string;
  total_expense: number;
  total_income: number;
}

export interface FinanceIncomeExpenseSummaryPoint {
  period: string;
  total_expense: number;
  total_income: number;
}

export interface FinanceIncomeExpenseSummary {
  average_expense: number;
  average_income: number;
  closing_balance: number;
  /** Currency of the totals. Absent while the database cannot name it. */
  currency?: string;
  data: FinanceIncomeExpenseSummaryPoint[];
  /** Some amounts were converted into that currency */
  is_estimated?: boolean;
  net_total: number;
  opening_balance: number;
  total_expense: number;
  total_income: number;
}

export interface FinanceBalanceAtDate {
  balance: number;
  date: string;
}

export interface FinanceBalanceTrendPoint {
  balance: number;
  date: string;
}

export interface FinanceCategoryBreakdownPoint {
  period: string;
  category_id: string | null;
  category_name: string;
  category_icon: string | null;
  category_color: string | null;
  total: number;
}
