import React, { useMemo } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatExpenseTotal,
  formatMoney,
  moneyAccessibilityLabel,
} from './formatMoney';
import { TransactionRowCard } from './TransactionRowCard';
import type {
  FinanceCategory,
  FinanceFlowTotals,
  FinanceTransaction,
  FinanceWallet,
  TransactionFilterKind,
} from './types';

export interface TransactionListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  periodLabel: string;
  transactions: readonly FinanceTransaction[];
  wallets: readonly FinanceWallet[];
  categories: readonly FinanceCategory[];
  flowTotals?: FinanceFlowTotals | null;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  kindFilter: TransactionFilterKind;
  onKindFilterChange: (kind: TransactionFilterKind) => void;
  selectedWalletId: string | null;
  onSelectWalletId: (walletId: string | null) => void;
  selectedCategoryId: string | null;
  onSelectCategoryId: (categoryId: string | null) => void;
  onClearFilters: () => void;
  showAmounts?: boolean;
  canCreateTransaction?: boolean;
  hasMore?: boolean;
  onToggleAmounts: () => void;
  onOpenTransaction: (transaction: FinanceTransaction) => void;
  onCreateTransaction?: () => void;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface TransactionSection {
  key: string;
  title: string;
  data: readonly FinanceTransaction[];
}

export function TransactionListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  periodLabel,
  transactions,
  wallets,
  categories,
  flowTotals,
  searchQuery,
  onSearchQueryChange,
  kindFilter,
  onKindFilterChange,
  selectedWalletId,
  onSelectWalletId,
  selectedCategoryId,
  onSelectCategoryId,
  onClearFilters,
  showAmounts = false,
  canCreateTransaction = true,
  hasMore = false,
  onToggleAmounts,
  onOpenTransaction,
  onCreateTransaction,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
}: TransactionListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const hasFilters =
    kindFilter !== 'all' ||
    selectedWalletId !== null ||
    selectedCategoryId !== null;
  const hasSearch = searchQuery.trim().length > 0;

  const walletOptions = useMemo(
    () => [
      { value: '__all__', label: m.financeAllWallets },
      ...wallets.map((w) => ({ value: w.id, label: w.name })),
    ],
    [wallets, m.financeAllWallets]
  );

  const categoryOptions = useMemo(
    () => [
      { value: '__all__', label: m.commonAll },
      ...categories.map((c) => ({ value: c.id, label: c.name })),
    ],
    [categories, m.commonAll]
  );

  const sections = useMemo<readonly TransactionSection[]>(() => {
    const map = new Map<string, TransactionSection>();
    for (const tx of transactions) {
      const existing = map.get(tx.dateGroupKey);
      if (existing) {
        map.set(tx.dateGroupKey, {
          ...existing,
          data: [...existing.data, tx],
        });
      } else {
        map.set(tx.dateGroupKey, {
          key: tx.dateGroupKey,
          title: tx.dateGroupLabel,
          data: [tx],
        });
      }
    }
    return Array.from(map.values());
  }, [transactions]);

  return (
    <Screen
      title={m.financeTransactions}
      subtitle={periodLabel}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
          <IconButton
            testID="tx-list-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
          {canCreateTransaction && onCreateTransaction ? (
            <IconButton
              testID="tx-list-create"
              icon="add"
              variant="primary"
              accessibilityLabel={m.financeNewTransaction}
              onPress={onCreateTransaction}
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={transactions.length > 0}
        errorBanner={errorBanner}
        emptyIcon="receipt-outline"
        onRetry={onRetry}
        onEmptyAction={canCreateTransaction ? onCreateTransaction : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeNoTransactions,
          emptyDescription: m.financeOverviewNoTransactionsBody,
          emptyActionLabel: m.financeAddFirstTransaction,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<FinanceTransaction, TransactionSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['2'], marginBottom: theme.space['2'] }}
            >
              <SearchField
                testID="tx-list-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.financeSearchTransactions}
                clearLabel={m.commonClearSearch}
              />
              <Tabs<TransactionFilterKind>
                testID="tx-list-kind-tabs"
                scrollable
                value={kindFilter}
                onChange={onKindFilterChange}
                items={[
                  { key: 'all', label: m.financeAll },
                  { key: 'income', label: m.financeIncome },
                  { key: 'expense', label: m.financeExpense },
                  { key: 'transfer', label: m.financeTransfers },
                ]}
              />
              <View style={[styles.filtersRow, { gap: theme.space['2'] }]}>
                <Select
                  testID="tx-filter-wallet"
                  style={styles.flex}
                  value={selectedWalletId ?? '__all__'}
                  options={walletOptions}
                  placeholder={m.financeSelectWallet}
                  closeLabel={m.commonClose}
                  onChange={(val) =>
                    onSelectWalletId(val === '__all__' ? null : val)
                  }
                />
                <Select
                  testID="tx-filter-category"
                  style={styles.flex}
                  value={selectedCategoryId ?? '__all__'}
                  options={categoryOptions}
                  placeholder={m.placeholderSelectCategory}
                  closeLabel={m.commonClose}
                  onChange={(val) =>
                    onSelectCategoryId(val === '__all__' ? null : val)
                  }
                />
              </View>
              {flowTotals && kindFilter !== 'transfer' ? (
                <View style={[styles.filtersRow, { gap: theme.space['2'] }]}>
                  {kindFilter !== 'expense'
                    ? (() => {
                        const incomeText = formatMoney(
                          flowTotals.income,
                          flowTotals.currency,
                          {
                            signed: true,
                            approximate: flowTotals.approximate,
                            showAmounts,
                          }
                        );
                        return (
                          <Card
                            style={[styles.flex, { gap: theme.space['0.5'] }]}
                          >
                            <Text variant="label" tone="muted">
                              {m.financeIn}
                            </Text>
                            <Text
                              variant="numeric"
                              tone="green"
                              accessibilityLabel={moneyAccessibilityLabel(
                                incomeText,
                                {
                                  showAmounts,
                                  hiddenLabel: m.financeHiddenAmount,
                                  unreadableLabel: m.financeUnreadableAmount,
                                }
                              )}
                            >
                              {incomeText}
                            </Text>
                          </Card>
                        );
                      })()
                    : null}
                  {kindFilter !== 'income'
                    ? (() => {
                        const expenseText = formatExpenseTotal(
                          flowTotals.expense,
                          flowTotals.currency,
                          {
                            approximate: flowTotals.approximate,
                            showAmounts,
                          }
                        );
                        return (
                          <Card
                            style={[styles.flex, { gap: theme.space['0.5'] }]}
                          >
                            <Text variant="label" tone="muted">
                              {m.financeOut}
                            </Text>
                            <Text
                              variant="numeric"
                              tone="destructive"
                              accessibilityLabel={moneyAccessibilityLabel(
                                expenseText,
                                {
                                  showAmounts,
                                  hiddenLabel: m.financeHiddenAmount,
                                  unreadableLabel: m.financeUnreadableAmount,
                                }
                              )}
                            >
                              {expenseText}
                            </Text>
                          </Card>
                        );
                      })()
                    : null}
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                hasSearch || hasFilters ? 'filter-outline' : 'receipt-outline'
              }
              title={
                hasSearch || hasFilters
                  ? m.financeNoSearchResults
                  : m.financeNoTransactions
              }
              description={
                hasFilters
                  ? m.financeFiltersHideResults
                  : m.financeOverviewNoTransactionsBody
              }
              actionLabel={
                hasSearch
                  ? m.commonClearSearch
                  : hasFilters
                    ? m.financeClearFilters
                    : canCreateTransaction && onCreateTransaction
                      ? m.financeAddFirstTransaction
                      : undefined
              }
              onAction={
                hasSearch
                  ? () => onSearchQueryChange('')
                  : hasFilters
                    ? onClearFilters
                    : onCreateTransaction
              }
            />
          }
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingTop: theme.space['3'],
                paddingBottom: theme.space['1'],
              }}
            >
              <Text variant="label" tone="muted" accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item }) => (
            <Card padded={false}>
              <TransactionRowCard
                transaction={item}
                locale={locale}
                showAmounts={showAmounts}
                onPress={() => onOpenTransaction(item)}
              />
            </Card>
          )}
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <View style={{ marginTop: theme.space['3'] }}>
                <Button
                  label={m.commonLoadMore}
                  variant="outline"
                  onPress={onLoadMore}
                  fullWidth
                />
              </View>
            ) : null
          }
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  filtersRow: { flexDirection: 'row' },
});
