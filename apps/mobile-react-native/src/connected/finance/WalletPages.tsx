import React, { useState } from 'react';
import { WalletDetailScreen } from '../../features/finance/WalletDetailScreen';
import { WalletListScreen } from '../../features/finance/WalletListScreen';
import { getMessages } from '../../l10n';
import { failureLine } from '../loadStatus';
import {
  flowItem,
  gateOf,
  partNotice,
  partsBanner,
  pausedBanner,
  transactionItems,
  walletItem,
} from './financeItems';
import { type PageProps, usePageReload, useStore } from './page';

export function WalletsPage({
  finance,
  locale,
  active,
  showAmounts,
  toggleAmounts,
  open,
  onBack,
}: PageProps) {
  const [query, setQuery] = useState('');
  const wallets = useStore(finance.wallets);
  const refreshControl = usePageReload(finance.wallets.refresh, active);
  return (
    <WalletListScreen
      {...gateOf(wallets, wallets.value !== undefined, locale)}
      locale={locale}
      wallets={(wallets.value ?? []).map((row) => walletItem(row, locale))}
      noWalletsTitle={getMessages(locale).financeNoVisibleWallets}
      searchQuery={query}
      onSearchQueryChange={setQuery}
      showAmounts={showAmounts}
      onToggleAmounts={toggleAmounts}
      canCreateWallet={false}
      onOpenWallet={({ id }) => open({ name: 'wallet', walletId: id })}
      onBack={onBack}
      onRetry={() => void finance.wallets.refresh()}
      refreshControl={refreshControl}
    />
  );
}

/** One wallet, its month and its transactions. */
export function WalletPage({
  finance,
  walletId,
  locale,
  active,
  showAmounts,
  toggleAmounts,
  open,
  onBack,
}: PageProps & { readonly walletId: string }) {
  const [list] = useState(() => finance.transactions({ walletId }, false));
  const [monthly] = useState(() => finance.monthOf(walletId));
  const wallets = useStore(finance.wallets);
  const transactions = useStore(list);
  const month = useStore(monthly);
  const load = (asked: boolean) =>
    Promise.all([
      finance.wallets.refresh(),
      monthly.refresh(),
      list.refresh(asked),
    ]);
  const refreshControl = usePageReload(load, active);

  const row = wallets.value?.find(({ id }) => id === walletId);
  // Only an answer without this wallet says that it is gone.
  const isGone = !row && wallets.value !== undefined && !wallets.failure;
  const gate = gateOf(wallets, row !== undefined || isGone, locale);
  const items = transactionItems(transactions.rows, wallets.value, locale);
  const listNotice = partNotice(transactions, locale);

  return (
    <WalletDetailScreen
      {...gate}
      errorBanner={
        gate.errorBanner ??
        partsBanner([transactions, month], locale) ??
        pausedBanner(transactions, locale)
      }
      locale={locale}
      wallet={row ? walletItem(row, locale) : null}
      workspaceCurrency=""
      periodLabel={new Intl.DateTimeFormat(locale, {
        month: 'long',
        year: 'numeric',
      }).format(month.value?.start ?? new Date())}
      flowTotals={
        month.value ? flowItem(month.value, row && [row], locale) : null
      }
      flowNotice={partNotice(month, locale)}
      transactions={items}
      listNotice={listNotice}
      hasMore={transactions.hasMore}
      loadingMore={transactions.more === 'loading'}
      moreError={failureLine(transactions.moreFailure, locale)}
      onLoadMore={() => void list.loadMore()}
      showAmounts={showAmounts}
      onToggleAmounts={toggleAmounts}
      canCreateTransaction={false}
      canEditWallet={false}
      onOpenTransaction={({ id }) => {
        const opened = transactions.rows.find((item) => item.id === id);
        if (!opened) return;
        const { loadedAt } = transactions;
        open({ name: 'transaction', row: opened, loadedAt });
      }}
      onBack={onBack}
      onRetry={() => void load(true)}
      refreshControl={refreshControl}
    />
  );
}
