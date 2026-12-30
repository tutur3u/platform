// Matches apps/mobile/lib/data/models/finance/transaction.dart, wallet.dart, budget.dart, category.dart, tag.dart, exchange_rate.dart, transaction_stats.dart

import {
  asBooleanOrDefault,
  asNullableBoolean,
  asNullableDecimalString,
  asNullableInt,
  asNullableString,
  asNumberFromNumOrString,
  asRequiredString,
  asStringOrDefault,
  expectRecord,
  isRecord,
} from '../shared/json';
import { parseDateKey } from '../shared/zonedTime';
import { decimalStringToRational } from './decimal';
import type {
  ExchangeRate,
  FinanceBudget,
  FinanceBudgetPeriod,
  FinanceBudgetStatus,
  FinanceCategory,
  FinanceTag,
  FinanceTransaction,
  FinanceWallet,
  InfiniteTransactionPage,
  TransactionStats,
  TransactionTag,
  TransactionTransfer,
} from './types';

function parseTransactionTag(raw: unknown): TransactionTag {
  const obj = expectRecord(raw, 'TransactionTag');
  return {
    id: asRequiredString(obj['id'], 'tag.id'),
    name: asRequiredString(obj['name'], 'tag.name'),
    color: asNullableString(obj['color']),
  };
}

function parseTransactionTransfer(raw: unknown): TransactionTransfer {
  const obj = expectRecord(raw, 'TransactionTransfer');
  return {
    linkedTransactionId: asRequiredString(
      obj['linked_transaction_id'],
      'transfer.linked_transaction_id'
    ),
    linkedWalletId: asRequiredString(
      obj['linked_wallet_id'],
      'transfer.linked_wallet_id'
    ),
    linkedWalletName: asStringOrDefault(obj['linked_wallet_name'], ''),
    linkedWalletCurrency: asNullableString(obj['linked_wallet_currency']),
    linkedAmount: asNullableDecimalString(obj['linked_amount']),
    isOrigin: asBooleanOrDefault(obj['is_origin'], false),
    isSynthetic: asBooleanOrDefault(obj['is_synthetic'], false),
  };
}

/** Parses a server transaction object (flat API or nested PostgREST join). */
export function parseTransaction(raw: unknown): FinanceTransaction {
  const obj = expectRecord(raw, 'Transaction');
  const categoryRaw = obj['category'];
  const walletRaw = obj['wallet'];
  const userRaw = obj['user'];
  const categoryObj = isRecord(categoryRaw) ? categoryRaw : null;
  const walletObj = isRecord(walletRaw) ? walletRaw : null;
  const userObj = isRecord(userRaw) ? userRaw : null;

  const tagsRaw = obj['tags'];
  const tags: TransactionTag[] = Array.isArray(tagsRaw)
    ? tagsRaw.map(parseTransactionTag)
    : [];

  const transferRaw = obj['transfer'];
  const transfer =
    transferRaw !== undefined && transferRaw !== null
      ? parseTransactionTransfer(transferRaw)
      : null;

  return {
    id: asRequiredString(obj['id'], 'transaction.id'),
    amount: asNullableDecimalString(obj['amount']),
    reportAmount: asNullableDecimalString(obj['report_amount']),
    reportCurrency: asNullableString(obj['report_currency']),
    description: asNullableString(obj['description']),
    categoryId: asNullableString(obj['category_id']),
    walletId: asNullableString(obj['wallet_id']),
    takenAt: asNullableString(obj['taken_at']),
    createdAt: asNullableString(obj['created_at']),
    categoryName:
      (categoryObj !== null ? asNullableString(categoryObj['name']) : null) ??
      (typeof categoryRaw === 'string' ? categoryRaw : null) ??
      asNullableString(obj['category_name']),
    categoryIcon: asNullableString(obj['category_icon']),
    categoryColor: asNullableString(obj['category_color']),
    walletName:
      (walletObj !== null ? asNullableString(walletObj['name']) : null) ??
      (typeof walletRaw === 'string' ? walletRaw : null) ??
      asNullableString(obj['wallet_name']),
    walletCurrency:
      (walletObj !== null ? asNullableString(walletObj['currency']) : null) ??
      asNullableString(obj['wallet_currency']),
    walletIcon:
      (walletObj !== null ? asNullableString(walletObj['icon']) : null) ??
      asNullableString(obj['wallet_icon']) ??
      asNullableString(obj['walletIcon']),
    walletImageSrc:
      (walletObj !== null ? asNullableString(walletObj['image_src']) : null) ??
      asNullableString(obj['wallet_image_src']) ??
      asNullableString(obj['walletImageSrc']),
    reportOptIn: asNullableBoolean(obj['report_opt_in']),
    isAmountConfidential: asNullableBoolean(obj['is_amount_confidential']),
    isDescriptionConfidential: asNullableBoolean(
      obj['is_description_confidential']
    ),
    isCategoryConfidential: asNullableBoolean(obj['is_category_confidential']),
    tags,
    creatorId: asNullableString(obj['creator_id']),
    platformCreatorId: asNullableString(obj['platform_creator_id']),
    creatorFullName:
      (userObj !== null ? asNullableString(userObj['full_name']) : null) ??
      asNullableString(obj['creator_full_name']),
    transfer,
  };
}

export function parseInfiniteTransactionResponse(
  raw: unknown
): InfiniteTransactionPage {
  const obj = expectRecord(raw, 'InfiniteTransactionResponse');
  const dataRaw = obj['data'];
  if (!Array.isArray(dataRaw)) {
    throw new Error('Expected array for InfiniteTransactionResponse.data');
  }
  return {
    data: dataRaw.map(parseTransaction),
    hasMore: asBooleanOrDefault(obj['hasMore'], false),
    nextCursor: asNullableString(obj['nextCursor']),
  };
}

export function parseWallet(raw: unknown): FinanceWallet {
  const obj = expectRecord(raw, 'Wallet');
  return {
    id: asRequiredString(obj['id'], 'wallet.id'),
    name: asNullableString(obj['name']),
    description: asNullableString(obj['description']),
    balance: asNullableDecimalString(obj['balance']),
    currency: asNullableString(obj['currency']),
    type: asNullableString(obj['type']),
    icon: asNullableString(obj['icon']),
    imageSrc: asNullableString(obj['image_src']),
    limit: asNullableDecimalString(obj['limit']),
    statementDate: asNullableInt(obj['statement_date']),
    paymentDate: asNullableInt(obj['payment_date']),
    reportOptIn: asNullableBoolean(obj['report_opt_in']),
    wsId: asNullableString(obj['ws_id']),
    createdAt: asNullableString(obj['created_at']),
    archivedAt: asNullableString(obj['archived_at']),
    isBalanceHidden: obj['is_balance_hidden'] === true,
  };
}

export function parseCategory(raw: unknown): FinanceCategory {
  const obj = expectRecord(raw, 'TransactionCategory');
  return {
    id: asRequiredString(obj['id'], 'category.id'),
    name: asNullableString(obj['name']),
    isExpense: asNullableBoolean(obj['is_expense']),
    wsId: asNullableString(obj['ws_id']),
    icon: asNullableString(obj['icon']),
    color: asNullableString(obj['color']),
    amount: asNullableDecimalString(obj['amount']),
    transactionCount: asNullableInt(obj['transaction_count']),
  };
}

export function parseTag(raw: unknown): FinanceTag {
  const obj = expectRecord(raw, 'FinanceTag');
  return {
    id: asRequiredString(obj['id'], 'tag.id'),
    name: asStringOrDefault(obj['name'], ''),
    color: asNullableString(obj['color']),
    description: asNullableString(obj['description']),
    wsId: asNullableString(obj['ws_id']),
    amount: asNullableDecimalString(obj['amount']),
    transactionCount: asNullableInt(obj['transaction_count']),
  };
}

export function parseExchangeRate(raw: unknown): ExchangeRate {
  const obj = expectRecord(raw, 'ExchangeRate');
  const rate = asNullableDecimalString(obj['rate']);
  const rat = rate === null ? null : decimalStringToRational(rate);
  if (rate === null || rat === null || rat.num <= 0n) {
    throw new Error('Invalid exchange rate value');
  }
  return {
    baseCurrency: asStringOrDefault(obj['base_currency'], 'USD'),
    targetCurrency: asStringOrDefault(obj['target_currency'], 'USD'),
    rate,
    date: asStringOrDefault(obj['date'], ''),
  };
}

export function parseTransactionStats(raw: unknown): TransactionStats {
  const obj = expectRecord(raw, 'TransactionStats');
  return {
    totalTransactions: asNullableInt(obj['totalTransactions']) ?? 0,
    totalIncome: asNullableDecimalString(obj['totalIncome']) ?? '0',
    totalExpense: asNullableDecimalString(obj['totalExpense']) ?? '0',
    netTotal: asNullableDecimalString(obj['netTotal']) ?? '0',
    hasRedactedAmounts: asBooleanOrDefault(obj['hasRedactedAmounts'], false),
    currency:
      asNullableString(obj['currency']) ??
      asNullableString(obj['walletCurrency']) ??
      asNullableString(obj['wallet_currency']),
  };
}

function parseBudgetPeriod(value: unknown): FinanceBudgetPeriod {
  if (value === 'yearly') return 'yearly';
  if (value === 'custom') return 'custom';
  return 'monthly';
}

export function parseBudget(raw: unknown): FinanceBudget {
  const obj = expectRecord(raw, 'FinanceBudget');
  const startStr = asNullableString(obj['start_date']);
  const endStr = asNullableString(obj['end_date']);
  return {
    id: asRequiredString(obj['id'], 'budget.id'),
    name: asStringOrDefault(obj['name'], '').trim(),
    description: asNullableString(obj['description']),
    amount: asNullableDecimalString(obj['amount']) ?? '0',
    spent: asNullableDecimalString(obj['spent']) ?? '0',
    currency: asNullableString(obj['currency']),
    isIncomplete: obj['is_incomplete'] === true,
    period: parseBudgetPeriod(obj['period']),
    startDate: (startStr !== null ? parseDateKey(startStr) : null) ?? {
      year: 1970,
      month: 1,
      day: 1,
    },
    endDate: endStr !== null ? parseDateKey(endStr) : null,
    alertThreshold: asNumberFromNumOrString(obj['alert_threshold']),
    categoryId: asNullableString(obj['category_id']),
    walletId: asNullableString(obj['wallet_id']),
  };
}

export function parseBudgetStatus(raw: unknown): FinanceBudgetStatus {
  const obj = expectRecord(raw, 'FinanceBudgetStatus');
  return {
    budgetId: asStringOrDefault(obj['budget_id'], ''),
    name: asStringOrDefault(obj['budget_name'], ''),
    percentageUsed: asNumberFromNumOrString(obj['percentage_used']) ?? 0,
    isOverBudget: obj['is_over_budget'] === true,
    isNearThreshold: obj['is_near_threshold'] === true,
  };
}
