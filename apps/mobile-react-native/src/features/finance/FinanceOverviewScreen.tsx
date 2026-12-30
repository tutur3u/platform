import React from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Section,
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
  wallets: readonly FinanceWallet[];
  monthLabel: string;
  monthTotals?: FinanceFlowTotals | null;
  recentTransactions: readonly FinanceTransaction[];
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
}

export function FinanceOverviewScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  workspaceCurrency,
  totalBalance,
  totalApproximate = false,
  wallets,
  monthLabel,
  monthTotals,
  recentTransactions,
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
}: FinanceOverviewScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const visibleRecent = recentTransactions.slice(0, 6);
  const formattedTotal =
    totalBalance === null
      ? m.financeBalanceHidden
      : formatMoney(totalBalance, workspaceCurrency, {
          approximate: totalApproximate,
          showAmounts,
        });
  const a11yMoney = (formatted: string) =>
    moneyAccessibilityLabel(formatted, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });
  const totalAccessibility =
    totalBalance === null ? m.financeBalanceHidden : a11yMoney(formattedTotal);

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
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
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
                title={m.financeNoWallets}
                description={m.financeOverviewNoWalletsBody}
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
                <Card
                  testID="finance-total-card"
                  style={[
                    styles.totalCard,
                    {
                      backgroundColor: theme.colors.primary,
                      borderColor: theme.colors.primary,
                      gap: theme.space['2'],
                    },
                  ]}
                >
                  <View style={styles.cardTop}>
                    <Text variant="label" tone="onPrimary">
                      {m.financeTotal}
                    </Text>
                    <Badge label={workspaceCurrency} tone="primary" />
                  </View>
                  <Text
                    variant="title"
                    tone="onPrimary"
                    accessibilityLabel={totalAccessibility}
                  >
                    {formattedTotal}
                  </Text>
                </Card>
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
                    accessibilityLabel={`${item.name}, ${item.balance === null ? m.financeBalanceHidden : a11yMoney(formatted)}`}
                    style={[styles.walletCard, { gap: theme.space['2'] }]}
                  >
                    <Text variant="ui" numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text variant="numeric">{formatted}</Text>
                    <Text variant="small" tone="muted" numberOfLines={1}>
                      {`${typeLabel} · ${item.currency}`}
                    </Text>
                  </Card>
                );
              }}
            />
          )}

          {monthTotals
            ? (() => {
                const incomeText = formatMoney(
                  monthTotals.income,
                  monthTotals.currency,
                  {
                    signed: true,
                    approximate: monthTotals.approximate,
                    showAmounts,
                  }
                );
                const expenseText = formatExpenseTotal(
                  monthTotals.expense,
                  monthTotals.currency,
                  {
                    approximate: monthTotals.approximate,
                    showAmounts,
                  }
                );
                return (
                  <Section title={monthLabel} grouped={false}>
                    <View style={[styles.flowRow, { gap: theme.space['3'] }]}>
                      <Card style={[styles.flex, { gap: theme.space['1'] }]}>
                        <Text variant="label" tone="muted">
                          {m.financeIncome}
                        </Text>
                        <Text
                          variant="numeric"
                          tone="green"
                          accessibilityLabel={a11yMoney(incomeText)}
                        >
                          {incomeText}
                        </Text>
                      </Card>
                      <Card style={[styles.flex, { gap: theme.space['1'] }]}>
                        <Text variant="label" tone="muted">
                          {m.financeExpense}
                        </Text>
                        <Text
                          variant="numeric"
                          tone="destructive"
                          accessibilityLabel={a11yMoney(expenseText)}
                        >
                          {expenseText}
                        </Text>
                      </Card>
                    </View>
                  </Section>
                );
              })()
            : null}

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
            {visibleRecent.length === 0 ? (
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
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  totalCard: { width: 224, justifyContent: 'space-between' },
  walletCard: { width: 176, justifyContent: 'space-between' },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  flowRow: { flexDirection: 'row' },
});
