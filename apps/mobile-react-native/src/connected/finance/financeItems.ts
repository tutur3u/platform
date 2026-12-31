import type { ApiFailure } from '../../data/account-api';
import {
  type FlowTotals,
  HIDDEN_TEXT,
  type WalletRow,
} from '../../data/finance-api';
import { formatMoney } from '../../features/finance/formatMoney';
import type {
  FinanceBudgetItem,
  FinanceCurrencyTotal,
  FinanceFlowTotals,
  FinanceTransaction,
  FinanceWallet,
} from '../../features/finance/types';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { computeBudgetProgress } from '../../logic/finance/budgets';
import type {
  FinanceBudget,
  FinanceTransaction as TransactionRow,
} from '../../logic/finance/types';
import { sumDecimalStrings } from '../../logic/shared/money';
import type { LoadState } from '../../state/tasks-controller';
import type { TransactionsState } from '../../state/transactions-controller';
import { withLastLoaded } from '../lastLoaded';
import { failureLine, screenStatus } from '../loadStatus';
import { shortText } from '../shortText';

/** The most rows one answer of the server can have. */
const FULL_ANSWER = 1000;

const NAME = 200;
const NOTE = 5000;

/** A name as it is shown, or `unnamed` without one. */
export const nameOf = (name: string | null, unnamed: string) =>
  shortText(name?.trim() || unnamed, NAME);

const currencyOf = (value: string | null) => (value ?? '').trim().toUpperCase();

/** An amount never shows without its currency; '' reads as unavailable. */
const inCurrency = (amount: string | null, currency: string) =>
  amount !== null && !currency ? '' : amount;

export function walletItem(row: WalletRow, locale: Locale): FinanceWallet {
  const currency = currencyOf(row.currency);
  return {
    id: row.id,
    name: nameOf(row.name, getMessages(locale).financeWallet),
    type: row.type === 'CREDIT' ? 'CREDIT' : 'STANDARD',
    currency,
    balance: row.isBalanceHidden ? null : inCurrency(row.balance, currency),
    creditLimit: currency ? row.limit : null,
    archived: row.archivedAt !== null,
    limited: row.limited,
  };
}

/** Keeps every digit; only what is shown is rounded. */
function exactSum(amounts: readonly string[]): string | null {
  const digits = amounts.map((value) => value.split('.')[1]?.length ?? 0);
  return sumDecimalStrings(amounts, Math.max(...digits));
}

const negated = (amount: string) =>
  amount.startsWith('-') ? amount.slice(1) : `-${amount}`;

/**
 * One exact total per currency over every wallet of the person, archived ones
 * too. Nothing is converted. No totals when some wallets may be missing.
 */
export function totalsByCurrency(
  wallets: readonly FinanceWallet[],
  locale: Locale
): FinanceCurrencyTotal[] {
  if (wallets.length >= FULL_ANSWER) return [];
  const groups = new Map<string, FinanceWallet[]>();
  for (const wallet of wallets) {
    if (!wallet.currency) continue;
    const group = groups.get(wallet.currency);
    if (group) group.push(wallet);
    else groups.set(wallet.currency, [wallet]);
  }
  return [...groups]
    .sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))
    .map(([currency, group]) => {
      const known = group.flatMap(({ balance }) =>
        balance === null ? [] : [balance]
      );
      const hidden = group.length - known.length;
      return {
        currency,
        amount: known.length === 0 ? null : exactSum(known),
        note:
          hidden > 0 && known.length > 0
            ? formatMessage(
                getMessages(locale).financeTotalWithoutHidden,
                { count: hidden },
                locale
              )
            : null,
      };
    });
}

/** Says how many wallets the totals leave out for want of a currency. */
export function totalsNotice(
  wallets: readonly FinanceWallet[],
  locale: Locale
): string | null {
  const count = wallets.filter(({ currency }) => !currency).length;
  return count === 0
    ? null
    : formatMessage(
        getMessages(locale).financeTotalsWithoutCurrency,
        { count },
        locale
      );
}

/** Without `wallets` nobody knows whether the person sees all of them. */
export function flowItem(
  totals: FlowTotals,
  wallets: readonly WalletRow[] | undefined,
  locale: Locale
): FinanceFlowTotals {
  const m = getMessages(locale);
  const notes = [
    totals.estimated && m.financeEstimated,
    (!wallets || wallets.some(({ limited }) => limited)) &&
      m.financeVisibleOnly,
  ].filter(Boolean);
  return {
    income: totals.income,
    expense: totals.expense,
    currency: totals.currency,
    approximate: totals.estimated,
    note: notes.join(' ') || null,
  };
}

const dayKey = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

/** Days follow the phone's own time zone. */
export function transactionItems(
  rows: readonly TransactionRow[],
  wallets: readonly WalletRow[] | undefined,
  locale: Locale,
  now = new Date()
): FinanceTransaction[] {
  const m = getMessages(locale);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'long' });
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const today = dayKey(now);
  const yesterday = dayKey(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  );
  const walletsById = new Map(wallets?.map((wallet) => [wallet.id, wallet]));
  return rows.map((row) => {
    const { transfer, amount } = row;
    const taken = new Date(row.takenAt ?? '');
    const key = dayKey(taken);
    const wallet = walletsById.get(row.walletId ?? '');
    const currency = currencyOf(row.walletCurrency ?? wallet?.currency ?? null);
    const otherCurrency = currencyOf(transfer?.linkedWalletCurrency ?? null);
    return {
      id: row.id,
      walletId: row.walletId ?? '',
      walletName: nameOf(
        row.walletName || (wallet?.name ?? null),
        m.financeWallet
      ),
      currency,
      amount: inCurrency(amount, currency),
      kind: transfer
        ? 'transfer'
        : amount?.startsWith('-')
          ? 'expense'
          : 'income',
      ...(transfer && {
        incoming: !transfer.isOrigin,
        destinationWalletId: transfer.linkedWalletId,
        destinationWalletName: transfer.linkedWalletName
          ? nameOf(transfer.linkedWalletName, m.financeWallet)
          : null,
        // The other side says as much as this one.
        destinationAmount: amount === null ? null : transfer.linkedAmount,
        destinationCurrency: otherCurrency || null,
      }),
      categoryId: row.categoryId,
      categoryName:
        row.isCategoryConfidential && row.categoryId === null
          ? m.financeConfidentialCategory
          : row.categoryName && nameOf(row.categoryName, m.financeCategory),
      description:
        row.isDescriptionConfidential && row.description === HIDDEN_TEXT
          ? m.financeConfidentialDescription
          : row.description && shortText(row.description, NOTE),
      takenAtLabel: time.format(taken),
      dateGroupKey: key,
      dateGroupLabel:
        key === today
          ? m.financeToday
          : key === yesterday
            ? m.financeYesterday
            : day.format(taken),
      reportOptIn: row.reportOptIn !== false,
      isAmountConfidential: row.isAmountConfidential === true,
      isDescriptionConfidential: row.isDescriptionConfidential === true,
      isCategoryConfidential: row.isCategoryConfidential === true,
      tags: row.tags.map((tag) => ({ ...tag, name: nameOf(tag.name, '') })),
    };
  });
}

export function budgetItem(
  budget: FinanceBudget,
  locale: Locale,
  now = new Date()
): FinanceBudgetItem {
  const m = getMessages(locale);
  const progress = computeBudgetProgress(
    budget,
    '',
    now,
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );
  const { currency } = progress;
  const money = (amount: string) => formatMoney(amount, currency);
  const left = exactSum([budget.amount, negated(budget.spent)]) ?? '';
  const isOver = progress.health === 'over';
  return {
    id: budget.id,
    name: nameOf(budget.name, m.financeBudgets),
    description: budget.description && shortText(budget.description, NOTE),
    period: budget.period,
    periodLabel: {
      monthly: m.financeBudgetMonthly,
      yearly: m.financeBudgetYearly,
      custom: m.financeBudgetCustom,
    }[budget.period],
    currency,
    limitLabel: money(budget.amount),
    limitRaw: budget.amount,
    spentLabel: money(budget.spent),
    // What is over the limit reads as an amount, not as a debt.
    remainingLabel: money(
      left.startsWith('-') ? (isOver ? negated(left) : '0') : left
    ),
    perDayLabel:
      progress.perDayRemaining === null
        ? null
        : money(progress.perDayRemaining),
    usedPercent: progress.progress * 100,
    health: (
      { onTrack: 'on_track', nearLimit: 'near_limit', over: 'over' } as const
    )[progress.health],
    daysLeft: progress.daysLeft,
    hasMissingRates: budget.isIncomplete,
  };
}

interface Part {
  readonly load: LoadState;
  readonly failure: ApiFailure | null;
  readonly loadedAt: number | null;
}

/**
 * What a screen says about a load. Earlier content stays, under the reason why
 * it is not up to date and the time it is from. An empty list is such content.
 */
export function gateOf(
  { load, failure, loadedAt }: Part,
  hasContent: boolean,
  locale: Locale
) {
  const line = failureLine(failure, locale);
  return {
    status: screenStatus(load, failure, hasContent),
    offline: !hasContent && failure === 'offline',
    errorBanner:
      hasContent && line ? withLastLoaded(line, loadedAt, locale) : null,
    errorDescription: line,
  };
}

/** Says above a page that some of its parts are missing or from earlier. */
export function partsBanner(
  parts: readonly Pick<Part, 'failure' | 'loadedAt'>[],
  locale: Locale
): string | null {
  const failed = parts.filter(
    ({ failure }) => failure && failure !== 'forbidden'
  );
  if (failed.length === 0) return null;
  const times = failed.flatMap(({ loadedAt }) => loadedAt ?? []);
  return withLastLoaded(
    getMessages(locale).financePartFailed,
    times.length > 0 ? Math.min(...times) : null,
    locale
  );
}

/** Says that a list stopped updating by itself, and how old it is. */
export const pausedBanner = (
  { paused, loadedAt }: Pick<TransactionsState, 'paused' | 'loadedAt'>,
  locale: Locale
) =>
  paused
    ? withLastLoaded(getMessages(locale).financeListPaused, loadedAt, locale)
    : null;

/** Why one part of a page has nothing to show; null when it is just empty. */
export function partNotice(
  { load, failure, loadedAt }: Part,
  locale: Locale
): string | null {
  const m = getMessages(locale);
  if (failure === 'forbidden') return m.screenNoPermissionDescription;
  if (load === 'loading' && loadedAt === null) return m.commonLoading;
  return failureLine(failure, locale) ?? null;
}
