import React from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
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

export interface WalletDetailScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  wallet: FinanceWallet | null;
  workspaceCurrency: string;
  periodLabel: string;
  flowTotals?: FinanceFlowTotals | null;
  transactions: readonly FinanceTransaction[];
  showAmounts?: boolean;
  canCreateTransaction?: boolean;
  canEditWallet?: boolean;
  hasMore?: boolean;
  onToggleAmounts: () => void;
  onEditWallet?: () => void;
  onCreateTransaction?: () => void;
  onCreateTransfer?: () => void;
  onOpenTransaction: (transaction: FinanceTransaction) => void;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function WalletDetailScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  wallet,
  workspaceCurrency,
  periodLabel,
  flowTotals,
  transactions,
  showAmounts = false,
  canCreateTransaction = true,
  canEditWallet = true,
  hasMore = false,
  onToggleAmounts,
  onEditWallet,
  onCreateTransaction,
  onCreateTransfer,
  onOpenTransaction,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
}: WalletDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const resolvedStatus: ScreenStatus =
    status === 'ready' && !wallet ? 'empty' : status;

  const a11yMoney = (formatted: string) =>
    moneyAccessibilityLabel(formatted, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });

  const formattedBalance = wallet
    ? wallet.balance === null
      ? m.financeBalanceHidden
      : formatMoney(wallet.balance, wallet.currency, { showAmounts })
    : '';

  return (
    <Screen
      title={wallet?.name || m.financeWallet}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
          <IconButton
            testID="wallet-detail-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
          {canCreateTransaction && onCreateTransaction ? (
            <IconButton
              testID="wallet-detail-create-tx"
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
        status={resolvedStatus}
        offline={offline}
        hasSavedContent={wallet !== null}
        errorBanner={errorBanner}
        emptyIcon="wallet-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeWalletNotFound,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {wallet ? (
          <FlatList
            data={transactions}
            keyExtractor={(tx) => tx.id}
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['3'],
            }}
            ListHeaderComponent={
              <View style={{ gap: theme.space['4'] }}>
                <Card
                  style={{
                    backgroundColor: theme.colors.primary,
                    borderColor: theme.colors.primary,
                    gap: theme.space['2'],
                  }}
                >
                  <Badge
                    label={`${wallet.type === 'CREDIT' ? m.financeWalletTypeCredit : m.financeWalletTypeStandard} · ${wallet.currency}`}
                    tone="primary"
                  />
                  <Text
                    variant="title"
                    tone="onPrimary"
                    accessibilityLabel={
                      wallet.balance === null
                        ? m.financeBalanceHidden
                        : a11yMoney(formattedBalance)
                    }
                  >
                    {formattedBalance}
                  </Text>
                  {wallet.convertedBalance ? (
                    <Text variant="numeric" tone="onPrimary">
                      {formatMoney(wallet.convertedBalance, workspaceCurrency, {
                        approximate: true,
                        showAmounts,
                      })}
                    </Text>
                  ) : null}
                  {wallet.creditLimit ? (
                    <Text variant="small" tone="onPrimary">
                      {`${m.financeWalletCreditLimit}: ${formatMoney(wallet.creditLimit, wallet.currency, { showAmounts })}`}
                    </Text>
                  ) : null}
                  <View
                    style={[
                      styles.actionsRow,
                      { gap: theme.space['2'], marginTop: theme.space['2'] },
                    ]}
                  >
                    {canCreateTransaction && onCreateTransfer ? (
                      <Button
                        testID="wallet-detail-transfer"
                        label={m.financeTransfer}
                        size="sm"
                        variant="secondary"
                        onPress={onCreateTransfer}
                      />
                    ) : null}
                    {canEditWallet && onEditWallet ? (
                      <Button
                        testID="wallet-detail-edit"
                        label={m.commonEdit}
                        size="sm"
                        variant="outline"
                        onPress={onEditWallet}
                      />
                    ) : null}
                  </View>
                </Card>

                {flowTotals ? (
                  <Section title={periodLabel} grouped={false}>
                    <View style={[styles.flowRow, { gap: theme.space['3'] }]}>
                      <Card style={[styles.flex, { gap: theme.space['1'] }]}>
                        <Text variant="label" tone="muted">
                          {m.financeIn}
                        </Text>
                        <Text variant="numeric" tone="green">
                          {formatMoney(flowTotals.income, flowTotals.currency, {
                            signed: true,
                            showAmounts,
                          })}
                        </Text>
                      </Card>
                      <Card style={[styles.flex, { gap: theme.space['1'] }]}>
                        <Text variant="label" tone="muted">
                          {m.financeOut}
                        </Text>
                        <Text variant="numeric" tone="destructive">
                          {formatExpenseTotal(
                            flowTotals.expense,
                            flowTotals.currency,
                            {
                              approximate: flowTotals.approximate,
                              showAmounts,
                            }
                          )}
                        </Text>
                      </Card>
                    </View>
                  </Section>
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <EmptyState
                icon="receipt-outline"
                title={m.financeNoTransactions}
                actionLabel={
                  canCreateTransaction && onCreateTransaction
                    ? m.financeAddFirstTransaction
                    : undefined
                }
                onAction={onCreateTransaction}
              />
            }
            renderItem={({ item, index }) => (
              <Card padded={false}>
                <TransactionRowCard
                  transaction={item}
                  locale={locale}
                  showAmounts={showAmounts}
                  divider={index < transactions.length - 1}
                  onPress={() => onOpenTransaction(item)}
                />
              </Card>
            )}
            ListFooterComponent={
              hasMore && onLoadMore ? (
                <Button
                  label={m.commonLoadMore}
                  variant="outline"
                  onPress={onLoadMore}
                  fullWidth
                />
              ) : null
            }
          />
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap' },
  flowRow: { flexDirection: 'row' },
});
