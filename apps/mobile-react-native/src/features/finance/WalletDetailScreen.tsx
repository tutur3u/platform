import React from 'react';
import {
  FlatList,
  type RefreshControlProps,
  StyleSheet,
  View,
} from 'react-native';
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
import { FinanceFlowCards } from './FinanceFlowCards';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import { LoadMoreFooter } from './LoadMoreFooter';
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
  /** Said in place of totals that could not be read. */
  flowNotice?: string | null;
  transactions: readonly FinanceTransaction[];
  showAmounts?: boolean;
  canCreateTransaction?: boolean;
  canEditWallet?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  moreError?: string | null;
  /** Said in place of transactions that are not there to show. */
  listNotice?: string | null;
  onToggleAmounts: () => void;
  onEditWallet?: () => void;
  onCreateTransaction?: () => void;
  onCreateTransfer?: () => void;
  onOpenTransaction: (transaction: FinanceTransaction) => void;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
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
  flowNotice,
  transactions,
  showAmounts = false,
  canCreateTransaction = true,
  canEditWallet = true,
  hasMore = false,
  loadingMore = false,
  moreError,
  listNotice,
  onToggleAmounts,
  onEditWallet,
  onCreateTransaction,
  onCreateTransfer,
  onOpenTransaction,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
  refreshControl,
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
            refreshControl={refreshControl}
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
                  <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
                    <Badge
                      label={`${wallet.type === 'CREDIT' ? m.financeWalletTypeCredit : m.financeWalletTypeStandard} · ${wallet.currency}`}
                      tone="primary"
                    />
                    {wallet.archived ? (
                      <Badge label={m.financeArchived} tone="neutral" />
                    ) : null}
                  </View>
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

                {flowTotals || flowNotice ? (
                  <Section title={periodLabel} grouped={false}>
                    {flowTotals ? (
                      <FinanceFlowCards
                        totals={flowTotals}
                        locale={locale}
                        showAmounts={showAmounts}
                        incomeLabel={m.financeIn}
                        expenseLabel={m.financeOut}
                      />
                    ) : (
                      <Text variant="body-sm" tone="muted">
                        {flowNotice}
                      </Text>
                    )}
                  </Section>
                ) : null}
                {wallet.limited ? (
                  <Text variant="small" tone="muted">
                    {m.financeWalletLimited}
                  </Text>
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <EmptyState
                icon="receipt-outline"
                title={listNotice ?? m.financeNoTransactions}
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
                <LoadMoreFooter
                  label={m.commonLoadMore}
                  loading={loadingMore}
                  error={moreError}
                  onPress={onLoadMore}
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
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap' },
});
