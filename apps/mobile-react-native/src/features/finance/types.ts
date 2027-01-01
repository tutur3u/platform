import type { IconName, SorbetHueName } from '../../ui';

export type WalletType = 'STANDARD' | 'CREDIT';
export type TransactionKind = 'expense' | 'income' | 'transfer';
export type TransactionFilterKind = 'all' | 'income' | 'expense' | 'transfer';

export interface FinanceWallet {
  id: string;
  name: string;
  type: WalletType;
  currency: string;
  /** Exact server-formatted decimal string (or null when server-redacted). */
  balance: string | null;
  convertedBalance?: string | null;
  creditLimit?: string | null;
  archived?: boolean;
  /** The person sees only its recent transactions. */
  limited?: boolean;
  description?: string | null;
  icon?: IconName;
}

export interface FinanceCategory {
  id: string;
  name: string;
  /** Null when the server does not say. */
  isExpense: boolean | null;
  /** Server-supplied category total as exact decimal string. */
  totalAmount?: string | null;
  transactionCount?: number;
  icon?: IconName;
  tone?: SorbetHueName;
  /** Optional raw #RRGGBB hex color from the server for lossless edits. */
  color?: string | null;
}

export interface FinanceTag {
  id: string;
  name: string;
  tone?: SorbetHueName;
  color?: string | null;
  description?: string | null;
}

export interface FinanceTransaction {
  id: string;
  walletId: string;
  walletName: string;
  destinationWalletId?: string | null;
  destinationWalletName?: string | null;
  currency: string;
  /** Exact signed server decimal string (null when confidential/redacted). */
  amount: string | null;
  /** A transfer that came into `walletName` from the other wallet. */
  incoming?: boolean;
  destinationAmount?: string | null;
  destinationCurrency?: string | null;
  kind: TransactionKind;
  categoryId?: string | null;
  categoryName?: string | null;
  description?: string | null;
  takenAtLabel: string;
  dateGroupKey: string;
  dateGroupLabel: string;
  reportOptIn: boolean;
  isAmountConfidential?: boolean;
  isDescriptionConfidential?: boolean;
  isCategoryConfidential?: boolean;
  tags?: readonly FinanceTag[];
}

export interface FinanceFlowTotals {
  income: string;
  /** Expense total as a non-negative magnitude from finance logic; screens add the minus sign. */
  expense: string;
  currency: string;
  approximate?: boolean;
  /** What the totals leave out or estimate. */
  note?: string | null;
}

/** The balances of all wallets in one currency. */
export interface FinanceCurrencyTotal {
  currency: string;
  /** Null when every balance in this currency is hidden. */
  amount: string | null;
  /** What the total leaves out. */
  note?: string | null;
}

export interface TransactionFormValues {
  kind: TransactionKind;
  amount: string;
  destinationAmount: string;
  walletId: string | null;
  destinationWalletId: string | null;
  categoryId: string | null;
  dateLabel: string | null;
  description: string;
  reportOptIn: boolean;
  isAmountConfidential: boolean;
  isDescriptionConfidential: boolean;
  isCategoryConfidential: boolean;
}

export type FinanceBudgetPeriod = 'monthly' | 'yearly' | 'custom';
export type FinanceBudgetHealth = 'on_track' | 'near_limit' | 'over';

export interface FinanceSelectOption {
  id: string;
  label: string;
  currency?: string;
}

export interface FinanceMonthlyBudgetSummary {
  currency: string;
  spentLabel: string;
  limitLabel: string;
  remainingLabel: string;
  usedPercent: number;
  health: FinanceBudgetHealth;
  hasMissingRates?: boolean;
}

export interface FinanceBudgetItem {
  id: string;
  name: string;
  description?: string | null;
  period: FinanceBudgetPeriod;
  periodLabel: string;
  currency: string;
  /** Preformatted money values from domain logic. */
  limitLabel: string;
  spentLabel: string;
  remainingLabel: string;
  perDayLabel?: string | null;
  limitRaw: string;
  /** Clamped 0..100+ percentage computed by domain logic. */
  usedPercent: number;
  health: FinanceBudgetHealth;
  daysLeft?: number | null;
  alertThresholdPercent?: number | null;
  /** ISO calendar dates (`YYYY-MM-DD`) used for form hydration and save payloads. */
  startDate?: string | null;
  endDate?: string | null;
  /** Optional display labels shown on cards or date fields. */
  startDateLabel?: string | null;
  endDateLabel?: string | null;
  walletId?: string | null;
  categoryId?: string | null;
  hasMissingRates?: boolean;
}

export interface FinanceBudgetSavePayload {
  id?: string;
  name: string;
  description: string | null;
  limitAmount: string;
  currency: string;
  period: FinanceBudgetPeriod;
  walletId: string | null;
  categoryId: string | null;
  startDate: string;
  endDate: string | null;
  alertThreshold: number | null;
}

export type FinanceDebtType = 'debt' | 'loan';
export type FinanceDebtStatus = 'active' | 'paid' | 'defaulted' | 'cancelled';
export type FinanceDebtFilterType = 'all' | FinanceDebtType;
export type FinanceDebtFilterStatus = 'all' | FinanceDebtStatus;
export type FinanceInterestType = 'simple' | 'compound';

export interface FinanceDebtsSummary {
  youOweLabel: string;
  owedToYouLabel: string;
  netPositionLabel: string;
}

export interface FinanceDebtItem {
  id: string;
  name: string;
  type: FinanceDebtType;
  status: FinanceDebtStatus;
  currency?: string;
  counterparty?: string | null;
  description?: string | null;
  walletId?: string | null;
  walletName?: string | null;
  /** Preformatted money values from domain logic. */
  principalLabel: string;
  principalRaw: string;
  paidLabel: string;
  interestPaidLabel?: string | null;
  remainingLabel: string;
  repaidPercent: number;
  interestRate?: string | null;
  interestType?: FinanceInterestType | null;
  /** ISO calendar dates (`YYYY-MM-DD`) preserved on save. */
  startDate?: string | null;
  dueDate?: string | null;
  startDateLabel?: string | null;
  dueDateLabel?: string | null;
  isOverdue?: boolean;
}

export interface FinanceDebtSavePayload {
  client_debt_id?: string;
  id?: string;
  name: string;
  type: FinanceDebtType;
  status: FinanceDebtStatus;
  currency: string;
  counterparty: string | null;
  principalAmount: string;
  interestRate: string | null;
  interestType: FinanceInterestType | null;
  startDate: string;
  dueDate: string | null;
  walletId: string | null;
  description: string | null;
}

export type FinanceRecurringFrequency =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'yearly';
export type FinanceRecurringTab = 'upcoming' | 'all';

export interface FinanceRecurringSummary {
  expectedInLabel: string;
  expectedOutLabel: string;
}

export interface FinanceRecurringItem {
  id: string;
  name: string;
  description?: string | null;
  currency?: string;
  /** Preformatted signed money label from domain logic (negative for expenses). */
  amountLabel: string;
  amountRaw: string;
  isExpense: boolean;
  frequency: FinanceRecurringFrequency;
  nextDateLabel?: string | null;
  /** ISO calendar dates (`YYYY-MM-DD`) preserved on save. */
  startDate?: string | null;
  endDate?: string | null;
  startDateLabel: string;
  endDateLabel?: string | null;
  walletId?: string | null;
  walletName?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  isActive: boolean;
}

export interface FinanceRecurringSavePayload {
  id?: string;
  name: string;
  description: string | null;
  signedAmount: string;
  frequency: FinanceRecurringFrequency;
  walletId: string;
  categoryId: string | null;
  startDate: string;
  endDate: string | null;
}

export type FinanceCategoryKind = 'expense' | 'income';

export interface FinanceCategoryItem {
  id: string;
  name: string;
  kind: FinanceCategoryKind;
  tone: SorbetHueName;
  icon?: string | null;
  color?: string | null;
  transactionCount?: number;
  totalAmountLabel?: string | null;
}

export interface FinanceCategorySavePayload {
  id?: string;
  name: string;
  isExpense: boolean;
  kind: FinanceCategoryKind;
  tone: SorbetHueName;
  icon: string | null;
  color: string | null;
}

export interface FinanceTagItem {
  id: string;
  name: string;
  color?: string | null;
  tone?: SorbetHueName;
  description?: string | null;
  transactionCount?: number;
}

export interface FinanceTagSavePayload {
  id?: string;
  name: string;
  color: string | null;
  description: string | null;
}

export type FinanceStatsPeriod = 'day' | 'week' | 'month' | 'year';

export interface FinanceBalanceTrend {
  data: readonly { date: string; balance: number }[];
  currency?: string;
  hasSeveralCurrencies?: boolean;
}

export interface FinanceTrendPoint {
  key: string;
  label: string;
  balanceLabel: string;
  /** Signed share of peak magnitude, from -100 to 100. Zero has no fill. */
  ratioPercent: number;
}

export interface FinanceCategoryBreakdownRow {
  id: string;
  name: string;
  kind?: FinanceCategoryKind;
  tone: SorbetHueName;
  amountLabel: string;
  sharePercent: number;
}

export interface FinanceStatsSummary {
  openingBalanceLabel: string;
  closingBalanceLabel: string;
  netChangeLabel: string;
  /** Preformatted income total (e.g., "+$3,000.00") from domain logic. */
  incomeLabel: string;
  /** Preformatted expense total (always negative or zero, e.g., "−$500.25") from domain logic. */
  expenseLabel: string;
  isConverted?: boolean;
  hasMissingRates?: boolean;
  trend: readonly FinanceTrendPoint[] | FinanceBalanceTrend;
  categories: readonly FinanceCategoryBreakdownRow[];
  expenseCategories?: readonly FinanceCategoryBreakdownRow[];
  incomeCategories?: readonly FinanceCategoryBreakdownRow[];
}
