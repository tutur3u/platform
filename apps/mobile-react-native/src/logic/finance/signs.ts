// Matches apps/mobile/lib/data/models/finance/transaction.dart and apps/mobile/lib/features/finance/view/transaction_detail_sheet_edit_dialog_logic.dart

import { parseTimestamp } from '../shared/zonedTime';
import {
  currencyFractionDigits,
  decimalStringToRational,
  minorToDecimalString,
  parseDecimalToMinorRounded,
} from './decimal';
import type {
  FinanceEntryKind,
  FinanceTransaction,
  TransactionTag,
} from './types';

/**
 * Applies the sign convention for a transaction kind to an unsigned or signed amount:
 * - income: positive magnitude
 * - expense: negative magnitude
 * - transfer: negative on origin leg, positive on destination leg
 * Zero remains unsigned (`0` / `0.00`).
 */
export function signedAmountForKind(
  amount: string,
  kind: FinanceEntryKind,
  currencyCode: string,
  isOrigin = true
): string | null {
  const scale = currencyFractionDigits(currencyCode);
  const minor = parseDecimalToMinorRounded(amount, scale);
  if (minor === null) return null;
  const abs = minor < 0n ? -minor : minor;
  if (abs === 0n) {
    return minorToDecimalString(0n, scale);
  }
  switch (kind) {
    case 'income':
      return minorToDecimalString(abs, scale);
    case 'expense':
      return minorToDecimalString(-abs, scale);
    case 'transfer':
      return minorToDecimalString(isOrigin ? -abs : abs, scale);
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

/** Returns the signed amount after switching a non-transfer transaction's category polarity. */
export function applyCategorySign(
  amount: string,
  isExpense: boolean,
  currencyCode: string
): string | null {
  return signedAmountForKind(
    amount,
    isExpense ? 'expense' : 'income',
    currencyCode
  );
}

/** Classifies a transaction row's kind; returns null when a non-transfer has null or zero amount. */
export function classifyTransactionKind(
  transaction: FinanceTransaction
): FinanceEntryKind | null {
  if (transaction.transfer !== null) {
    return 'transfer';
  }
  if (transaction.amount === null) {
    return null;
  }
  const parsed = decimalStringToRational(transaction.amount);
  if (parsed === null || parsed.num === 0n) {
    return null;
  }
  return parsed.num > 0n ? 'income' : 'expense';
}

function displayGroupingKey(transaction: FinanceTransaction): string {
  const transfer = transaction.transfer;
  if (transfer === null) {
    return transaction.id;
  }
  const ids = [transaction.id, transfer.linkedTransactionId].sort();
  return `transfer:${ids.join('::')}`;
}

function preferTransactionForDisplay(
  existing: FinanceTransaction,
  candidate: FinanceTransaction
): FinanceTransaction {
  const existingIsOrigin = existing.transfer?.isOrigin ?? false;
  const candidateIsOrigin = candidate.transfer?.isOrigin ?? false;
  if (candidateIsOrigin && !existingIsOrigin) {
    return candidate;
  }
  return existing;
}

function looksLikeTransferPair(
  a: FinanceTransaction,
  b: FinanceTransaction
): boolean {
  if (a.transfer !== null || b.transfer !== null) return false;
  if (a.reportOptIn !== false || b.reportOptIn !== false) return false;
  if (
    a.walletId === null ||
    b.walletId === null ||
    a.walletId === b.walletId ||
    a.amount === null ||
    b.amount === null
  ) {
    return false;
  }

  const aVal = decimalStringToRational(a.amount);
  const bVal = decimalStringToRational(b.amount);
  if (aVal === null || bVal === null || aVal.num === 0n || bVal.num === 0n) {
    return false;
  }
  if (aVal.num < 0n === bVal.num < 0n) {
    return false;
  }
  // Exact opposite values: a + b === 0
  if (aVal.num * bVal.den + bVal.num * aVal.den !== 0n) {
    return false;
  }

  const aTs = parseTimestamp(a.takenAt ?? a.createdAt);
  const bTs = parseTimestamp(b.takenAt ?? b.createdAt);
  if (aTs === null || bTs === null || aTs.getTime() !== bTs.getTime()) {
    return false;
  }

  const aDesc = (a.description ?? '').trim().toLowerCase();
  const bDesc = (b.description ?? '').trim().toLowerCase();
  return aDesc === bDesc;
}

function mergeTags(
  first: readonly TransactionTag[],
  second: readonly TransactionTag[]
): TransactionTag[] {
  const byId = new Map<string, TransactionTag>();
  for (const tag of first) {
    byId.set(tag.id, tag);
  }
  for (const tag of second) {
    byId.set(tag.id, tag);
  }
  return Array.from(byId.values());
}

function absoluteDecimalString(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('-')) return trimmed.slice(1);
  if (trimmed.startsWith('+')) return trimmed.slice(1);
  return trimmed;
}

function buildSyntheticTransfer(
  first: FinanceTransaction,
  second: FinanceTransaction
): FinanceTransaction {
  const firstVal =
    first.amount !== null ? decimalStringToRational(first.amount) : null;
  const secondVal =
    second.amount !== null ? decimalStringToRational(second.amount) : null;
  const firstNegative = (firstVal?.num ?? 0n) < 0n;
  const secondNegative = (secondVal?.num ?? 0n) < 0n;

  const origin = firstNegative || !secondNegative ? first : second;
  const destination = origin === first ? second : first;

  const originDesc = origin.description?.trim() ?? '';
  return {
    id: origin.id,
    amount: origin.amount,
    reportAmount: null,
    reportCurrency: null,
    description:
      originDesc.length > 0 ? origin.description : destination.description,
    categoryId: null,
    walletId: origin.walletId,
    takenAt: origin.takenAt ?? destination.takenAt,
    createdAt: origin.createdAt ?? destination.createdAt,
    categoryName: null,
    categoryIcon: null,
    categoryColor: null,
    walletName: origin.walletName,
    walletCurrency: origin.walletCurrency,
    walletIcon: origin.walletIcon,
    walletImageSrc: origin.walletImageSrc,
    reportOptIn: false,
    isAmountConfidential:
      origin.isAmountConfidential ?? destination.isAmountConfidential,
    isDescriptionConfidential:
      origin.isDescriptionConfidential ?? destination.isDescriptionConfidential,
    isCategoryConfidential: false,
    tags: mergeTags(origin.tags, destination.tags),
    creatorFullName: origin.creatorFullName ?? destination.creatorFullName,
    creatorId: origin.creatorId ?? destination.creatorId,
    platformCreatorId:
      origin.platformCreatorId ?? destination.platformCreatorId,
    transfer: {
      linkedTransactionId: destination.id,
      linkedWalletId: destination.walletId ?? '',
      linkedWalletName: destination.walletName ?? '',
      linkedWalletCurrency: destination.walletCurrency,
      linkedAmount: absoluteDecimalString(destination.amount),
      isOrigin: true,
      isSynthetic: true,
    },
  };
}

/**
 * Collapses paired transfer legs into a single display row, preferring the
 * origin leg for explicit transfers and heuristically pairing unlinked
 * same-timestamp opposite-sign rows with `reportOptIn === false`.
 */
export function collapseTransferTransactions(
  transactions: readonly FinanceTransaction[]
): FinanceTransaction[] {
  const emittedTransferKeys = new Set<string>();
  const handledIds = new Set<string>();
  const preferredByKey = new Map<string, FinanceTransaction>();
  const collapsed: FinanceTransaction[] = [];

  for (const tx of transactions) {
    if (tx.transfer === null) continue;
    const key = displayGroupingKey(tx);
    const existing = preferredByKey.get(key);
    preferredByKey.set(
      key,
      existing === undefined ? tx : preferTransactionForDisplay(existing, tx)
    );
  }

  for (const tx of transactions) {
    if (handledIds.has(tx.id)) continue;

    if (tx.transfer !== null) {
      const key = displayGroupingKey(tx);
      if (!emittedTransferKeys.has(key)) {
        emittedTransferKeys.add(key);
        const preferred = preferredByKey.get(key);
        if (preferred !== undefined) {
          collapsed.push(preferred);
        }
      }
      handledIds.add(tx.id);
      handledIds.add(tx.transfer.linkedTransactionId);
      continue;
    }

    let heuristicPair: FinanceTransaction | null = null;
    for (const candidate of transactions) {
      if (candidate.id === tx.id || handledIds.has(candidate.id)) continue;
      if (looksLikeTransferPair(tx, candidate)) {
        heuristicPair = candidate;
        break;
      }
    }

    if (heuristicPair !== null) {
      handledIds.add(tx.id);
      handledIds.add(heuristicPair.id);
      collapsed.push(buildSyntheticTransfer(tx, heuristicPair));
      continue;
    }

    handledIds.add(tx.id);
    collapsed.push(tx);
  }

  return collapsed;
}
