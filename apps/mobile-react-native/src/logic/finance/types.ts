// Matches apps/mobile/lib/data/models/finance/transaction.dart, wallet.dart, budget.dart, category.dart, tag.dart, exchange_rate.dart, transaction_stats.dart

import type { CalendarDate } from '../shared/zonedTime';

export type WalletType = 'STANDARD' | 'CREDIT';

export type FinanceTransactionKind = 'all' | 'income' | 'expense' | 'transfer';

export type FinanceEntryKind = 'income' | 'expense' | 'transfer';

export type FinancePeriodKind = 'day' | 'week' | 'month' | 'year';

export type FinanceBudgetPeriod = 'monthly' | 'yearly' | 'custom';

export type FinanceBudgetHealth = 'onTrack' | 'nearLimit' | 'over';

export interface TransactionTag {
  readonly id: string;
  readonly name: string;
  readonly color: string | null;
}

export interface TransactionTransfer {
  readonly linkedTransactionId: string;
  readonly linkedWalletId: string;
  readonly linkedWalletName: string;
  readonly linkedWalletCurrency: string | null;
  readonly linkedAmount: string | null;
  readonly isOrigin: boolean;
  readonly isSynthetic: boolean;
}

export interface FinanceTransaction {
  readonly id: string;
  readonly amount: string | null;
  readonly reportAmount: string | null;
  readonly reportCurrency: string | null;
  readonly description: string | null;
  readonly categoryId: string | null;
  readonly walletId: string | null;
  readonly takenAt: string | null;
  readonly createdAt: string | null;
  readonly categoryName: string | null;
  readonly categoryIcon: string | null;
  readonly categoryColor: string | null;
  readonly walletName: string | null;
  readonly walletCurrency: string | null;
  readonly walletIcon: string | null;
  readonly walletImageSrc: string | null;
  readonly reportOptIn: boolean | null;
  readonly isAmountConfidential: boolean | null;
  readonly isDescriptionConfidential: boolean | null;
  readonly isCategoryConfidential: boolean | null;
  readonly tags: readonly TransactionTag[];
  readonly creatorFullName: string | null;
  readonly creatorId: string | null;
  readonly platformCreatorId: string | null;
  readonly transfer: TransactionTransfer | null;
}

export interface InfiniteTransactionPage {
  readonly data: readonly FinanceTransaction[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface FinanceWallet {
  readonly id: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly balance: string | null;
  readonly currency: string | null;
  readonly type: string | null;
  readonly icon: string | null;
  readonly imageSrc: string | null;
  readonly limit: string | null;
  readonly statementDate: number | null;
  readonly paymentDate: number | null;
  readonly reportOptIn: boolean | null;
  readonly wsId: string | null;
  readonly createdAt: string | null;
  readonly archivedAt: string | null;
  readonly isBalanceHidden: boolean;
}

export interface FinanceCategory {
  readonly id: string;
  readonly name: string | null;
  readonly isExpense: boolean | null;
  readonly wsId: string | null;
  readonly icon: string | null;
  readonly color: string | null;
  readonly amount: string | null;
  readonly transactionCount: number | null;
}

export interface FinanceTag {
  readonly id: string;
  readonly name: string;
  readonly color: string | null;
  readonly description: string | null;
  readonly wsId: string | null;
  readonly amount: string | null;
  readonly transactionCount: number | null;
}

export interface ExchangeRate {
  readonly baseCurrency: string;
  readonly targetCurrency: string;
  readonly rate: string;
  readonly date: string;
}

export interface TransactionStats {
  readonly totalTransactions: number;
  readonly totalIncome: string;
  /** Total expense as a positive magnitude (>= 0). */
  readonly totalExpense: string;
  readonly netTotal: string;
  readonly hasRedactedAmounts: boolean;
  readonly currency: string | null;
}

export interface FinanceBudget {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly amount: string;
  readonly spent: string;
  readonly currency: string | null;
  readonly isIncomplete: boolean;
  readonly period: FinanceBudgetPeriod;
  readonly startDate: CalendarDate;
  readonly endDate: CalendarDate | null;
  readonly alertThreshold: number | null;
  readonly categoryId: string | null;
  readonly walletId: string | null;
}

export interface FinanceBudgetStatus {
  readonly budgetId: string;
  readonly name: string;
  readonly percentageUsed: number;
  readonly isOverBudget: boolean;
  readonly isNearThreshold: boolean;
}

export interface FinanceTransactionQuery {
  readonly kind: FinanceTransactionKind;
  readonly categoryId: string | null;
  readonly tagId: string | null;
  readonly creatorId: string | null;
  readonly isCustomDateRange: boolean;
  /** Inclusive start bound in UTC epoch ms. */
  readonly startMs: number | null;
  /** Exclusive end bound in UTC epoch ms. */
  readonly endMs: number | null;
}

export interface FinancePeriod {
  readonly kind: FinancePeriodKind;
  readonly startDate: CalendarDate;
  readonly endDate: CalendarDate;
  readonly startMs: number;
  readonly endMs: number;
}
