import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { FinanceApi } from '../../data/finance-api';
import { useAmounts } from '../../state/amounts-visibility';
import { FinanceModel } from '../../state/finance-model';
import type { FeatureProps } from '../shell/features';
import { BudgetsPage, CategoriesPage } from './MorePages';
import { OverviewPage } from './OverviewPage';
import type { FinancePage, PageProps } from './page';
import { TransactionPage, TransactionsPage } from './TransactionPages';
import { WalletPage, WalletsPage } from './WalletPages';

/** The finances of one workspace, to read only. */
export function FinanceFeature({
  workspace,
  api,
  locale,
  onBack,
}: FeatureProps) {
  const [finance] = useState(
    () => new FinanceModel(new FinanceApi(api), workspace.id, api)
  );
  const [pages, setPages] = useState<readonly FinancePage[]>([]);
  const amounts = useAmounts(api.userId);
  const close = useCallback(() => setPages((old) => old.slice(0, -1)), []);
  const hasPages = pages.length > 0;

  useEffect(() => {
    if (!hasPages) return;
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => step.remove();
  }, [hasPages, close]);

  const common = {
    ...amounts,
    finance,
    locale,
    open: (page: FinancePage) => setPages((old) => [...old, page]),
  };
  return (
    <>
      <View style={hasPages ? styles.hidden : styles.flex}>
        <OverviewPage {...common} active={!hasPages} onBack={onBack} />
      </View>
      {pages.map((page, index) => {
        const active = index === pages.length - 1;
        return (
          <View
            // Pages only come and go at the end.
            key={`${index}:${page.name}`}
            style={active ? styles.flex : styles.hidden}
          >
            <Page {...common} page={page} active={active} onBack={close} />
          </View>
        );
      })}
    </>
  );
}

function Page({ page, ...props }: PageProps & { readonly page: FinancePage }) {
  switch (page.name) {
    case 'wallets':
      return <WalletsPage {...props} />;
    case 'wallet':
      return <WalletPage {...props} walletId={page.walletId} />;
    case 'transactions':
      return <TransactionsPage {...props} />;
    case 'transaction':
      return (
        <TransactionPage {...props} row={page.row} loadedAt={page.loadedAt} />
      );
    case 'categories':
      return <CategoriesPage {...props} />;
    case 'budgets':
      return <BudgetsPage {...props} />;
  }
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
});
