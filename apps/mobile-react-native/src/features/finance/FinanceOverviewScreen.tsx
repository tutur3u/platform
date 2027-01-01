import React from 'react';
import {
  FlatList,
  type RefreshControlProps,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  EmptyState,
  IconButton,
  type IconName,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { FinanceFlowCards } from './FinanceFlowCards';
import { FinanceTotalCard } from './FinanceTotalCard';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import { TransactionRowCard } from './TransactionRowCard';
import type {
  FinanceCurrencyTotal,
  FinanceFlowTotals,
  FinanceTransaction,
  FinanceWallet,
} from './types';

export interface FinanceOverviewScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  workspaceCurrency: string;
  /** Pre-computed server total as exact decimal string (null if all hidden). */
  totalBalance: string | null;
  totalApproximate?: boolean;
  /** One total per currency, in place of `totalBalance`. */
  totals?: readonly FinanceCurrencyTotal[];
  /** What the totals leave out. */
  totalsNotice?: string | null;
  wallets: readonly FinanceWallet[];
  monthLabel: string;
  monthTotals?: FinanceFlowTotals | null;
  /** Said in place of totals that could not be read. */
  monthNotice?: string | null;
  recentTransactions: readonly FinanceTransaction[];
  /** Said in place of transactions that are not there to show. */
  recentNotice?: string | null;
  /** Further pages, below everything else. */
  links?: readonly {
    readonly id: string;
    readonly label: string;
    readonly icon: IconName;
    readonly onPress: () => void;
  }[];
  showAmounts?: boolean;
  canCreateTransaction?: boolean;
  onToggleAmounts: () => void;
  onOpenSearch?: () => void;
  onCreateTransaction?: () => void;
  onCreateWallet?: () => void;
  onOpenWallet: (wallet: FinanceWallet) => void;
  onOpenAllTransactions: () => void;
  onOpenTransaction: (transaction: FinanceTransaction) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Said when there are no wallets to show. */
  noWalletsTitle?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

export function FinanceOverviewScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  workspaceCurrency,
  totalBalance,
  totalApproximate = false,
  totals,
  totalsNotice,
  wallets,
  monthLabel,
  monthTotals,
  monthNotice,
  recentTransactions,
  recentNotice,
  links = [],
  showAmounts = false,
  canCreateTransaction = true,
  onToggleAmounts,
  onOpenSearch,
  onCreateTransaction,
  onCreateWallet,
  onOpenWallet,
  onOpenAllTransactions,
  onOpenTransaction,
  onBack,
  onRetry,
  errorDescription,
  noWalletsTitle,
  refreshControl,
}: FinanceOverviewScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const visibleRecent = recentTransactions.slice(0, 6);
  const shownTotals = totals ?? [
    { currency: workspaceCurrency, amount: totalBalance },
  ];
  const a11yMoney = (formatted: string) =>
    moneyAccessibilityLabel(formatted, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });

  return (
    <Screen
      title={m.navFinance}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
          {onOpenSearch ? (
            <IconButton
              testID="finance-overview-search"
              icon="search-outline"
              accessibilityLabel={m.commonSearch}
              onPress={onOpenSearch}
            />
          ) : null}
          <IconButton
            testID="finance-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
          {canCreateTransaction && onCreateTransaction ? (
            <IconButton
              testID="finance-overview-create"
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
        hasSavedContent={wallets.length > 0 || recentTransactions.length > 0}
        errorBanner={errorBanner}
        emptyIcon="wallet-outline"
        onRetry={onRetry}
        onEmptyAction={onCreateWallet}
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
          noPermissionDescription: m.financeNoAccess,
        }}
      >
        <ScrollView
          refreshControl={refreshControl}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['5'],
          }}
        >
          {wallets.length === 0 ? (
            <Card>
              <EmptyState
                icon="wallet-outline"
                title={noWalletsTitle ?? m.financeNoWallets}
                description={
                  noWalletsTitle ? undefined : m.financeOverviewNoWalletsBody
                }
                actionLabel={
                  onCreateWallet ? m.financeCreateFirstWallet : undefined
                }
                onAction={onCreateWallet}
              />
            </Card>
          ) : (
            <FlatList
              horizontal
              data={wallets}
              keyExtractor={(w) => w.id}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: theme.space['3'] }}
              ListHeaderComponent={
                <View style={[styles.flowRow, { gap: theme.space['3'] }]}>
                  {shownTotals.map((total) => (
                    <FinanceTotalCard
                      key={total.currency}
                      testID={
                        totals
                          ? `finance-total-${total.currency}`
                          : 'finance-total-card'
                      }
                      total={total}
                      approximate={!totals && totalApproximate}
                      locale={locale}
                      showAmounts={showAmounts}
                    />
                  ))}
                </View>
              }
              renderItem={({ item }) => {
                const formatted =
                  item.balance === null
                    ? m.financeBalanceHidden
                    : formatMoney(item.balance, item.currency, { showAmounts });
                const typeLabel =
                  item.type === 'CREDIT'
                    ? m.financeWalletTypeCredit
                    : m.financeWalletTypeStandard;
                return (
                  <Card
                    testID={`finance-wallet-card-${item.id}`}
                    onPress={() => onOpenWallet(item)}
                    accessibilityLabel={`${item.name}${item.archived ? `, ${m.financeArchived}` : ''}, ${item.balance === null ? m.financeBalanceHidden : a11yMoney(formatted)}`}
                    style={[styles.walletCard, { gap: theme.space['2'] }]}
                  >
                    <Text variant="ui" numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text variant="numeric">{formatted}</Text>
                    <Text variant="small" tone="muted" numberOfLines={1}>
                      {`${item.archived ? m.financeArchived : typeLabel} · ${item.currency}`}
                    </Text>
                  </Card>
                );
              }}
            />
          )}
          {totalsNotice ? (
            <Text variant="small" tone="muted">
              {totalsNotice}
            </Text>
          ) : null}

          {monthTotals || monthNotice ? (
            <Section title={monthLabel} grouped={false}>
              {monthTotals ? (
                <FinanceFlowCards
                  totals={monthTotals}
                  locale={locale}
                  showAmounts={showAmounts}
                  incomeLabel={m.financeIncome}
                  expenseLabel={m.financeExpense}
                />
              ) : (
                <Text variant="body-sm" tone="muted">
                  {monthNotice}
                </Text>
              )}
            </Section>
          ) : null}

          <Section
            title={m.financeRecent}
            trailing={
              <Button
                testID="finance-recent-all"
                label={m.financeAll}
                size="sm"
                variant="ghost"
                onPress={onOpenAllTransactions}
              />
            }
          >
            {recentNotice && visibleRecent.length === 0 ? (
              <View style={{ padding: theme.space['4'] }}>
                <Text variant="body-sm" tone="muted">
                  {recentNotice}
                </Text>
              </View>
            ) : visibleRecent.length === 0 ? (
              <EmptyState
                icon="receipt-outline"
                title={m.financeNoTransactions}
                description={m.financeOverviewNoTransactionsBody}
                actionLabel={
                  canCreateTransaction && onCreateTransaction
                    ? m.financeAddFirstTransaction
                    : undefined
                }
                onAction={onCreateTransaction}
              />
            ) : (
              visibleRecent.map((tx, idx) => (
                <TransactionRowCard
                  key={tx.id}
                  transaction={tx}
                  locale={locale}
                  showAmounts={showAmounts}
                  divider={idx < visibleRecent.length - 1}
                  onPress={() => onOpenTransaction(tx)}
                />
              ))
            )}
          </Section>

          {links.length > 0 ? (
            <Section>
              {links.map(({ id, label, icon, onPress }, index) => (
                <ListRow
                  key={id}
                  testID={`finance-open-${id}`}
                  title={label}
                  leadingIcon={icon}
                  showChevron
                  divider={index < links.length - 1}
                  onPress={onPress}
                />
              ))}
            </Section>
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  walletCard: { width: 176, justifyContent: 'space-between' },
  flowRow: { flexDirection: 'row' },
});
