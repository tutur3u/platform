import React, { useEffect, useRef, useState } from 'react';
import { TransactionDetailScreen } from '../../features/finance/TransactionDetailScreen';
import { TransactionListScreen } from '../../features/finance/TransactionListScreen';
import { getMessages } from '../../l10n';
import type { FinanceTransaction } from '../../logic/finance/types';
import { monthPeriod } from '../../state/finance-model';
import { failureLine } from '../loadStatus';
import {
  flowItem,
  gateOf,
  nameOf,
  partsBanner,
  pausedBanner,
  transactionItems,
  walletItem,
} from './financeItems';
import { type PageProps, usePageReload, useStore } from './page';

const TYPING_MS = 350;

const periods = {
  all: () => ({ start: null, end: null }),
  thisMonth: () => monthPeriod(),
  lastMonth: () => monthPeriod(-1),
};
type Period = keyof typeof periods;

export function TransactionsPage({
  finance,
  locale,
  active,
  showAmounts,
  toggleAmounts,
  open,
  onBack,
}: PageProps) {
  const m = getMessages(locale);
  const [list] = useState(() => finance.transactions({}, true));
  const state = useStore(list);
  const wallets = useStore(finance.wallets);
  const categories = useStore(finance.categories);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState<Period>('all');
  const reload = (asked: boolean) => {
    const { start } = list.getSnapshot().filter;
    const now = periods[period]();
    // The chosen month moves on with the calendar.
    return now.start?.getTime() === start?.getTime()
      ? list.refresh(asked)
      : list.setFilter(now);
  };
  const load = (asked: boolean) =>
    Promise.all([
      reload(asked),
      finance.wallets.refresh(),
      finance.categories.refresh(),
    ]);
  const refreshControl = usePageReload(load, active);
  const { filter } = state;
  const search = query.trim();
  useEffect(() => {
    if (search === list.getSnapshot().filter.search) return;
    const timer = setTimeout(() => void list.setFilter({ search }), TYPING_MS);
    return () => clearTimeout(timer);
  }, [list, search]);

  // Once there was an answer, the search field stays while a filter loads.
  const opened = useRef(false);
  opened.current ||= state.answered;
  const gate = gateOf(state, opened.current, locale);
  const parts = [
    wallets,
    categories,
    // Totals are never shown from earlier.
    {
      failure: state.totalsFailed ? ('unavailable' as const) : null,
      loadedAt: null,
    },
  ];

  return (
    <TransactionListScreen
      {...gate}
      errorBanner={
        gate.errorBanner ??
        partsBanner(parts, locale) ??
        pausedBanner(state, locale)
      }
      locale={locale}
      periodLabel=""
      period={{
        value: period,
        chosen: period !== 'all',
        options: [
          { value: 'all', label: m.financeAllTime },
          { value: 'thisMonth', label: m.timerThisMonth },
          { value: 'lastMonth', label: m.financeLastMonth },
        ],
        onChange: (value) => {
          const next = value as Period;
          setPeriod(next);
          void list.setFilter(periods[next]());
        },
      }}
      transactions={transactionItems(state.rows, wallets.value, locale)}
      results={
        state.answered
          ? state.hasMore
            ? 'incomplete'
            : 'complete'
          : state.load === 'failed'
            ? 'failed'
            : 'loading'
      }
      wallets={(wallets.value ?? []).map((row) => walletItem(row, locale))}
      categories={(categories.value ?? []).map(({ id, name, isExpense }) => ({
        id,
        name: nameOf(name, m.financeCategory),
        isExpense,
      }))}
      flowTotals={
        state.totals ? flowItem(state.totals, wallets.value, locale) : null
      }
      flowNotice={state.totalsFailed ? m.financeTotalsFailed : null}
      searchQuery={query}
      onSearchQueryChange={setQuery}
      kindFilter={filter.kind}
      onKindFilterChange={(kind) => void list.setFilter({ kind })}
      selectedWalletId={filter.walletId}
      onSelectWalletId={(walletId) => void list.setFilter({ walletId })}
      selectedCategoryId={filter.categoryId}
      onSelectCategoryId={(categoryId) => void list.setFilter({ categoryId })}
      onClearFilters={() => {
        setPeriod('all');
        void list.setFilter({
          ...periods.all(),
          kind: 'all',
          walletId: null,
          categoryId: null,
        });
      }}
      hasMore={state.hasMore}
      loadingMore={state.more === 'loading'}
      moreError={failureLine(state.moreFailure, locale)}
      onLoadMore={() => void list.loadMore()}
      showAmounts={showAmounts}
      onToggleAmounts={toggleAmounts}
      canCreateTransaction={false}
      onOpenTransaction={({ id }) => {
        const row = state.rows.find((item) => item.id === id);
        if (row) open({ name: 'transaction', row, loadedAt: state.loadedAt });
      }}
      onBack={onBack}
      onRetry={() => void load(true)}
      refreshControl={refreshControl}
    />
  );
}

export function TransactionPage({
  finance,
  row,
  loadedAt,
  locale,
  active,
  showAmounts,
  toggleAmounts,
  onBack,
}: PageProps & {
  readonly row: FinanceTransaction;
  readonly loadedAt: number | null;
}) {
  const [detail] = useState(() => finance.transaction(row, loadedAt));
  const state = useStore(detail);
  const wallets = useStore(finance.wallets);
  const refreshControl = usePageReload(detail.refresh, active);
  // Only an answer says that it is gone.
  const isGone = state.value === null && !state.failure;
  const [item] = transactionItems(
    state.value ? [state.value] : [],
    wallets.value,
    locale
  );
  return (
    <TransactionDetailScreen
      {...gateOf(state, Boolean(state.value) || isGone, locale)}
      locale={locale}
      transaction={item ?? null}
      showAmounts={showAmounts}
      onToggleAmounts={toggleAmounts}
      canEdit={false}
      canDelete={false}
      onBack={onBack}
      onRetry={() => void detail.refresh()}
      refreshControl={refreshControl}
    />
  );
}
