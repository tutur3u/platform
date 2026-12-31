import React, { useMemo } from 'react';
import {
  FlatList,
  type RefreshControlProps,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import type { FinanceWallet } from './types';

export interface WalletListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  wallets: readonly FinanceWallet[];
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  showAmounts?: boolean;
  canCreateWallet?: boolean;
  onToggleAmounts: () => void;
  onOpenWallet: (wallet: FinanceWallet) => void;
  onCreateWallet?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Said when there are no wallets to show. */
  noWalletsTitle?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

export function WalletListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  wallets,
  searchQuery,
  onSearchQueryChange,
  showAmounts = false,
  canCreateWallet = true,
  onToggleAmounts,
  onOpenWallet,
  onCreateWallet,
  onBack,
  onRetry,
  errorDescription,
  noWalletsTitle,
  refreshControl,
}: WalletListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const query = normalizeSearchText(searchQuery);

  const filtered = useMemo(() => {
    if (!query) return wallets;
    return wallets.filter((w) =>
      matchesSearchQuery([w.name, w.currency], searchQuery)
    );
  }, [wallets, query, searchQuery]);

  return (
    <Screen
      title={m.financeWallets}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
          <IconButton
            testID="wallets-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
          {canCreateWallet && onCreateWallet ? (
            <IconButton
              testID="wallets-create"
              icon="add"
              variant="primary"
              accessibilityLabel={m.financeCreateWallet}
              onPress={onCreateWallet}
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={wallets.length > 0}
        errorBanner={errorBanner}
        emptyIcon="wallet-outline"
        onRetry={onRetry}
        onEmptyAction={canCreateWallet ? onCreateWallet : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeNoWallets,
          emptyDescription: m.financeOverviewNoWalletsBody,
          emptyActionLabel: m.financeCreateFirstWallet,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          data={filtered}
          refreshControl={refreshControl}
          keyExtractor={(item) => item.id}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
          ListHeaderComponent={
            <SearchField
              testID="wallets-search"
              value={searchQuery}
              onChangeText={onSearchQueryChange}
              placeholder={m.financeSearchWallets}
              clearLabel={m.commonClearSearch}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={query ? 'search-outline' : 'wallet-outline'}
              title={
                query
                  ? m.commonNoSearchResults
                  : (noWalletsTitle ?? m.financeNoWallets)
              }
              actionLabel={
                query
                  ? m.commonClearSearch
                  : canCreateWallet && onCreateWallet
                    ? m.financeCreateWallet
                    : undefined
              }
              onAction={query ? () => onSearchQueryChange('') : onCreateWallet}
            />
          }
          renderItem={({ item }) => {
            const balance =
              item.balance === null
                ? m.financeBalanceHidden
                : formatMoney(item.balance, item.currency, { showAmounts });
            const typeLabel =
              item.type === 'CREDIT'
                ? m.financeWalletTypeCredit
                : m.financeWalletTypeStandard;
            const balanceA11y =
              item.balance === null
                ? m.financeBalanceHidden
                : moneyAccessibilityLabel(balance, {
                    showAmounts,
                    hiddenLabel: m.financeHiddenAmount,
                    unreadableLabel: m.financeUnreadableAmount,
                  });
            return (
              <Card
                testID={`wallet-row-${item.id}`}
                onPress={() => onOpenWallet(item)}
                accessibilityLabel={`${item.name}${item.archived ? `, ${m.financeArchived}` : ''}, ${balanceA11y}`}
              >
                <View style={[styles.row, { gap: theme.space['3'] }]}>
                  <View style={[styles.flex, { gap: theme.space['1'] }]}>
                    <Text variant="heading">{item.name}</Text>
                    <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
                      <Badge
                        label={typeLabel}
                        tone={item.type === 'CREDIT' ? 'purple' : 'blue'}
                        calm
                      />
                      <Badge label={item.currency} tone="neutral" calm />
                      {item.archived ? (
                        <Badge label={m.financeArchived} tone="neutral" calm />
                      ) : null}
                    </View>
                  </View>
                  <Text variant="numeric">{balance}</Text>
                </View>
              </Card>
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
});
