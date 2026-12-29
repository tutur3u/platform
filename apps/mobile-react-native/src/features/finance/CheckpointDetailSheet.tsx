import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Card, ListRow, Sheet, Text, useTheme } from '../../ui';
import { CheckpointAmountsCard } from './CheckpointAmountsCard';
import { isCheckpointPending, isZeroDecimal } from './checkpointLogic';
import type {
  FinanceCheckpoint,
  FinanceCheckpointInterval,
} from './checkpointTypes';

export interface CheckpointDetailSheetProps {
  checkpoint: FinanceCheckpoint | null;
  interval: FinanceCheckpointInterval | null;
  checkedAtLabel: string;
  intervalRangeLabel: string | null;
  showAmounts: boolean;
  locale: Locale;
  reviewLoading: boolean;
  canUpdateWallets: boolean;
  canViewTransactions: boolean;
  canCreateTransactions: boolean;
  hasSaveHandler: boolean;
  hasDeleteHandler: boolean;
  hasReconcileHandler: boolean;
  hasToggleReviewHandler: boolean;
  onClose: () => void;
  onToggleReview: (checkpoint: FinanceCheckpoint) => void;
  onEdit: (checkpoint: FinanceCheckpoint) => void;
  onDelete: (checkpoint: FinanceCheckpoint) => void;
  onAdjustCheckpoint: (checkpoint: FinanceCheckpoint) => void;
  onAdjustInterval: (
    checkpoint: FinanceCheckpoint,
    interval: FinanceCheckpointInterval
  ) => void;
}

export function CheckpointDetailSheet({
  checkpoint,
  interval,
  checkedAtLabel,
  intervalRangeLabel,
  showAmounts,
  locale,
  reviewLoading,
  canUpdateWallets,
  canViewTransactions,
  canCreateTransactions,
  hasSaveHandler,
  hasDeleteHandler,
  hasReconcileHandler,
  hasToggleReviewHandler,
  onClose,
  onToggleReview,
  onEdit,
  onDelete,
  onAdjustCheckpoint,
  onAdjustInterval,
}: CheckpointDetailSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const pending = checkpoint ? isCheckpointPending(checkpoint) : false;
  const canReview =
    Boolean(checkpoint?.reviewAvailable) &&
    canUpdateWallets &&
    canViewTransactions &&
    !pending &&
    hasToggleReviewHandler;
  const canAdjust =
    checkpoint !== null &&
    canCreateTransactions &&
    !pending &&
    !isZeroDecimal(checkpoint.currentVariance) &&
    hasReconcileHandler;
  const canAdjustInterval =
    checkpoint !== null &&
    interval !== null &&
    !interval.isClean &&
    canCreateTransactions &&
    !pending &&
    hasReconcileHandler;

  return (
    <Sheet
      visible={checkpoint !== null}
      onClose={() => {
        if (!reviewLoading) onClose();
      }}
      dismissDisabled={reviewLoading}
      title={m.financeCheckpointsShortLabel}
      closeLabel={m.commonClose}
      testID="checkpoint-detail-sheet"
    >
      {checkpoint ? (
        <View style={{ gap: theme.space['3'] }}>
          {checkpoint.note ? (
            <Text variant="body-sm" tone="muted">
              {checkpoint.note}
            </Text>
          ) : null}

          <CheckpointAmountsCard
            testID="checkpoint-detail-amounts"
            actual={checkpoint.actualBalance}
            ledger={checkpoint.currentLedgerBalance}
            variance={checkpoint.currentVariance}
            currency={checkpoint.currency}
            coveredTimeLabel={checkedAtLabel}
            showAmounts={showAmounts}
            locale={locale}
          />

          {interval && intervalRangeLabel ? (
            <CheckpointAmountsCard
              testID="checkpoint-detail-interval-amounts"
              actual={interval.actualDelta}
              ledger={interval.ledgerDelta}
              variance={interval.intervalVariance}
              currency={interval.currency}
              coveredTimeLabel={intervalRangeLabel}
              isInterval
              transactionCount={interval.transactionCount}
              showAmounts={showAmounts}
              locale={locale}
            />
          ) : null}

          {checkpoint.reviewAvailable ? (
            <Card padded={false}>
              <ListRow
                testID="checkpoint-detail-review-row"
                title={
                  checkpoint.reviewedAt == null
                    ? m.financeCheckpointNeedsReview
                    : m.financeCheckpointReviewed
                }
                trailing={
                  canReview ? (
                    <Button
                      testID="checkpoint-detail-review-toggle"
                      label={
                        checkpoint.reviewedAt == null
                          ? m.financeCheckpointMarkReviewed
                          : m.financeCheckpointReopen
                      }
                      size="sm"
                      variant="secondary"
                      loading={reviewLoading}
                      disabled={reviewLoading}
                      onPress={() => onToggleReview(checkpoint)}
                    />
                  ) : undefined
                }
              />
            </Card>
          ) : null}

          <View style={[styles.actions, { gap: theme.space['2'] }]}>
            {canAdjust ? (
              <Button
                testID="checkpoint-detail-adjust"
                label={m.financeCheckpointsCreateAdjustment}
                variant="primary"
                disabled={reviewLoading}
                onPress={() => onAdjustCheckpoint(checkpoint)}
                fullWidth
              />
            ) : null}

            {canAdjustInterval && interval ? (
              <Button
                testID="checkpoint-detail-interval-adjust"
                label={m.financeCheckpointsWindows}
                variant="secondary"
                disabled={reviewLoading}
                onPress={() => onAdjustInterval(checkpoint, interval)}
                fullWidth
              />
            ) : null}

            {canUpdateWallets && hasSaveHandler ? (
              <Button
                testID="checkpoint-detail-edit"
                label={m.commonEdit}
                variant="secondary"
                disabled={reviewLoading}
                onPress={() => onEdit(checkpoint)}
                fullWidth
              />
            ) : null}

            {canUpdateWallets && hasDeleteHandler ? (
              <Button
                testID="checkpoint-detail-delete"
                label={m.commonDelete}
                variant="ghost"
                disabled={reviewLoading}
                onPress={() => onDelete(checkpoint)}
                fullWidth
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: {
    width: '100%',
  },
});
