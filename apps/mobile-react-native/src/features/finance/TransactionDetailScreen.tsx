import React, { useState } from 'react';
import {
  type RefreshControlProps,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  Dialog,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import { transferTitle } from './transferTitle';
import type { FinanceTransaction } from './types';

export interface TransactionDetailScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  transaction: FinanceTransaction | null;
  showAmounts?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  onToggleAmounts: () => void;
  onEdit?: () => void;
  onToggleReportOptIn?: (optIn: boolean) => void;
  onDelete?: () => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

export function TransactionDetailScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  transaction,
  showAmounts = false,
  canEdit = true,
  canDelete = true,
  onToggleAmounts,
  onEdit,
  onToggleReportOptIn,
  onDelete,
  onDeleteError,
  onBack,
  onRetry,
  errorDescription,
  refreshControl,
}: TransactionDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteLock = useSubmitLock({ onError: onDeleteError });

  const resolvedStatus: ScreenStatus =
    status === 'ready' && !transaction ? 'empty' : status;

  const isTransfer = transaction?.kind === 'transfer';
  const isHidden = transaction?.amount === null;
  const amountText = isHidden
    ? m.financeHiddenAmount
    : transaction
      ? formatMoney(transaction.amount, transaction.currency, {
          signed: !isTransfer,
          showAmounts,
        })
      : '';

  return (
    <Screen
      title={m.financeTransactionDetails}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
          <IconButton
            testID="tx-detail-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
          {canEdit && transaction && onEdit ? (
            <IconButton
              testID="tx-detail-edit"
              icon="create-outline"
              accessibilityLabel={m.financeEditTransaction}
              onPress={onEdit}
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={resolvedStatus}
        offline={offline}
        hasSavedContent={transaction !== null}
        errorBanner={errorBanner}
        emptyIcon="receipt-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeTransactionEmptyTitle,
          emptyDescription: m.financeTransactionEmptyDescription,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {transaction ? (
          <ScrollView
            refreshControl={refreshControl}
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['4'],
            }}
          >
            <Card style={{ gap: theme.space['2'] }}>
              <Text variant="label" tone="muted">
                {isTransfer
                  ? transferTitle(transaction, m.financeWallet)
                  : transaction.categoryName || transaction.walletName}
              </Text>
              <Text
                variant="title"
                tone={
                  isTransfer
                    ? 'primary'
                    : isHidden
                      ? 'muted'
                      : transaction.kind === 'income'
                        ? 'green'
                        : 'destructive'
                }
                accessibilityLabel={moneyAccessibilityLabel(amountText, {
                  showAmounts,
                  hiddenLabel: m.financeHiddenAmount,
                  unreadableLabel: m.financeUnreadableAmount,
                })}
              >
                {amountText}
              </Text>
              {isTransfer &&
              transaction.destinationAmount &&
              transaction.destinationCurrency ? (
                <Text variant="numeric" tone="muted">
                  {formatMoney(
                    transaction.destinationAmount,
                    transaction.destinationCurrency,
                    {
                      showAmounts,
                    }
                  )}
                </Text>
              ) : null}
              {transaction.description ? (
                <Text variant="body-sm" tone="muted">
                  {transaction.description}
                </Text>
              ) : null}
            </Card>

            <Section title={m.financeQuickActions}>
              <ListRow
                title={m.financeWallet}
                value={transaction.walletName}
                leadingIcon="wallet-outline"
                divider
              />
              {!isTransfer ? (
                <ListRow
                  title={m.financeCategory}
                  value={transaction.categoryName || m.taskBoardDetailNone}
                  leadingIcon="pricetag-outline"
                  divider
                />
              ) : null}
              <ListRow
                title={m.financeTransactionDate}
                value={transaction.takenAtLabel}
                leadingIcon="calendar-outline"
                divider={Boolean(onToggleReportOptIn)}
              />
              {onToggleReportOptIn ? (
                <View style={{ paddingHorizontal: theme.space['4'] }}>
                  <Switch
                    testID="tx-detail-report-opt-in"
                    label={
                      transaction.reportOptIn
                        ? m.financeReportOptIn
                        : m.financeExcludedFromReports
                    }
                    value={transaction.reportOptIn}
                    disabled={!canEdit}
                    onValueChange={onToggleReportOptIn}
                  />
                </View>
              ) : null}
            </Section>

            {transaction.tags && transaction.tags.length > 0 ? (
              <Section title={m.financeTags}>
                <View
                  testID="tx-detail-tags"
                  style={[
                    styles.chips,
                    { padding: theme.space['3'], gap: theme.space['2'] },
                  ]}
                >
                  {transaction.tags.map((tag) => (
                    <Badge
                      key={tag.id}
                      label={tag.name}
                      tone={tag.tone ?? 'blue'}
                      calm
                    />
                  ))}
                </View>
              </Section>
            ) : null}

            {transaction.isAmountConfidential ||
            transaction.isDescriptionConfidential ||
            transaction.isCategoryConfidential ? (
              <View style={[styles.chips, { gap: theme.space['2'] }]}>
                {transaction.isAmountConfidential ? (
                  <Badge
                    label={m.financeConfidentialAmount}
                    tone="destructive"
                  />
                ) : null}
                {transaction.isDescriptionConfidential ? (
                  <Badge
                    label={m.financeConfidentialDescription}
                    tone="destructive"
                  />
                ) : null}
                {transaction.isCategoryConfidential ? (
                  <Badge
                    label={m.financeConfidentialCategory}
                    tone="destructive"
                  />
                ) : null}
              </View>
            ) : null}

            {canDelete && onDelete ? (
              <Button
                testID="tx-detail-delete"
                label={m.financeDeleteTransaction}
                variant="destructive"
                icon="trash-outline"
                disabled={deleteLock.isLocked}
                loading={deleteLock.isLocked}
                onPress={() => setConfirmDelete(true)}
                fullWidth
              />
            ) : null}
          </ScrollView>
        ) : null}

        <Dialog
          testID="tx-delete-dialog"
          visible={confirmDelete}
          title={m.financeDeleteTransaction}
          description={
            isTransfer
              ? m.financeDeleteTransferConfirm
              : m.financeDeleteTransactionConfirm
          }
          confirmLabel={m.commonDelete}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={deleteLock.isLocked}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            if (!onDelete) return;
            deleteLock.run(async () => {
              await onDelete();
              setConfirmDelete(false);
            });
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
});
