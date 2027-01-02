import React, { useMemo } from 'react';
import {
  type RefreshControlProps,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  type SelectOption,
  SkeletonRows,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { FinanceFlowCards } from './FinanceFlowCards';
import { LoadMoreFooter } from './LoadMoreFooter';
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
  /** Said in place of totals that could not be read. */
  flowNotice?: string | null;
  /** Why the list is empty; `complete` when nothing matches. */
  results?: 'complete' | 'incomplete' | 'loading' | 'failed';
  /** Lets the person choose the period. */
  period?: {
    readonly value: string;
    /** The person chose a period, so it counts as a filter. */
    readonly chosen: boolean;
    readonly options: readonly SelectOption<string>[];
    readonly onChange: (value: string) => void;
  };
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
  loadingMore?: boolean;
  moreError?: string | null;
  onToggleAmounts: () => void;
  onOpenTransaction: (transaction: FinanceTransaction) => void;
  onCreateTransaction?: () => void;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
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
  flowNotice,
  results = 'complete',
  period,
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
  loadingMore = false,
  moreError,
  onToggleAmounts,
  onOpenTransaction,
  onCreateTransaction,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
  refreshControl,
}: TransactionListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const hasFilters =
    kindFilter !== 'all' ||
    period?.chosen === true ||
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
    const map = new Map<
      string,
      TransactionSection & { readonly data: FinanceTransaction[] }
    >();
    for (const tx of transactions) {
      const { dateGroupKey: key, dateGroupLabel: title } = tx;
      const existing = map.get(key);
      if (existing) existing.data.push(tx);
      else map.set(key, { key, title, data: [tx] });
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
          refreshControl={refreshControl}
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
              {period ? (
                <Select
                  testID="tx-filter-period"
                  value={period.value}
                  options={period.options}
                  placeholder={m.financeAllTime}
                  closeLabel={m.commonClose}
                  onChange={period.onChange}
                />
              ) : null}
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
                <FinanceFlowCards
                  totals={flowTotals}
                  locale={locale}
                  showAmounts={showAmounts}
                  incomeLabel={m.financeIn}
                  expenseLabel={m.financeOut}
                  only={kindFilter === 'all' ? undefined : kindFilter}
                />
              ) : flowNotice ? (
                <Text variant="body-sm" tone="muted">
                  {flowNotice}
                </Text>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            results === 'failed' ? null : results === 'loading' ? (
              <SkeletonRows count={5} loadingLabel={m.commonLoading} />
            ) : results === 'incomplete' ? (
              <EmptyState
                icon="filter-outline"
                title={m.financeNoMatchSoFar}
                description={m.financeNoMatchSoFarBody}
              />
            ) : (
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
            )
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
              <LoadMoreFooter
                label={m.commonLoadMore}
                loading={loadingMore}
                error={moreError}
                onPress={onLoadMore}
              />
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
