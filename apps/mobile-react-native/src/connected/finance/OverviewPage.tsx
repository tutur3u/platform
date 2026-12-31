import React from 'react';
import { FinanceOverviewScreen } from '../../features/finance/FinanceOverviewScreen';
import { getMessages } from '../../l10n';
import {
  flowItem,
  gateOf,
  partNotice,
  partsBanner,
  totalsByCurrency,
  totalsNotice,
  transactionItems,
  walletItem,
} from './financeItems';
import { type PageProps, usePageReload, useStore } from './page';

/** Balances, this month and the latest transactions, each read by itself. */
export function OverviewPage({
  finance,
  locale,
  active,
  showAmounts,
  toggleAmounts,
  open,
  onBack,
}: PageProps) {
  const m = getMessages(locale);
  const wallets = useStore(finance.wallets);
  const month = useStore(finance.month);
  const recent = useStore(finance.recent);
  const load = () =>
    Promise.all([
      finance.wallets.refresh(),
      finance.month.refresh(),
      finance.recent.refresh(),
    ]);
  const refreshControl = usePageReload(load, active);

  const rows = wallets.value ?? [];
  const items = rows.map((row) => walletItem(row, locale));
  const start = month.value?.start ?? new Date();
  // Nothing to see in any part is no access, not an empty workspace.
  const noAccess =
    wallets.value?.length === 0 &&
    recent.failure === 'forbidden' &&
    month.failure === 'forbidden';
  const gate = gateOf(wallets, wallets.value !== undefined, locale);

  return (
    <FinanceOverviewScreen
      {...gate}
      status={noAccess ? 'no-permission' : gate.status}
      errorBanner={gate.errorBanner ?? partsBanner([month, recent], locale)}
      locale={locale}
      workspaceCurrency=""
      totalBalance={null}
      totals={totalsByCurrency(items, locale)}
      totalsNotice={totalsNotice(items, locale)}
      wallets={items}
      noWalletsTitle={m.financeNoVisibleWallets}
      monthLabel={new Intl.DateTimeFormat(locale, {
        month: 'long',
        year: 'numeric',
      }).format(start)}
      monthTotals={
        month.value ? flowItem(month.value, wallets.value, locale) : null
      }
      monthNotice={partNotice(month, locale)}
      recentTransactions={transactionItems(recent.value ?? [], rows, locale)}
      recentNotice={partNotice(recent, locale)}
      links={[
        {
          id: 'wallets',
          label: m.financeWallets,
          icon: 'wallet-outline',
          onPress: () => open({ name: 'wallets' }),
        },
        {
          id: 'categories',
          label: m.financeCategories,
          icon: 'pricetag-outline',
          onPress: () => open({ name: 'categories' }),
        },
        {
          id: 'budgets',
          label: m.financeBudgets,
          icon: 'pie-chart-outline',
          onPress: () => open({ name: 'budgets' }),
        },
      ]}
      canCreateTransaction={false}
      showAmounts={showAmounts}
      onToggleAmounts={toggleAmounts}
      onOpenWallet={({ id }) => open({ name: 'wallet', walletId: id })}
      onOpenAllTransactions={() => open({ name: 'transactions' })}
      onOpenTransaction={({ id }) => {
        const row = recent.value?.find((item) => item.id === id);
        if (!row) return;
        open({ name: 'transaction', row, loadedAt: recent.loadedAt });
      }}
      onBack={onBack}
      onRetry={() => void load()}
      refreshControl={refreshControl}
    />
  );
}
