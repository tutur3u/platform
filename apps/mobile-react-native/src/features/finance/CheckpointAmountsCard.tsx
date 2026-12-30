import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  formatMoney,
  moneyAccessibilityLabel,
  UNREADABLE_AMOUNT,
} from '../../logic/finance/decimal';
import { Card, ListRow, Text } from '../../ui';
import { checkpointVarianceTextTone } from './checkpointLogic';

export interface CheckpointAmountsCardProps {
  /** Exact decimal string (actual balance or interval actual delta). */
  actual: string;
  /** Exact decimal string (ledger balance or interval ledger delta). */
  ledger: string;
  /** Exact signed decimal string (null when currencies mismatch or unreadable). */
  variance: string | null;
  currency: string;
  /** Time or time window covered by this difference. */
  coveredTimeLabel: string;
  isInterval?: boolean;
  transactionCount?: number;
  showAmounts: boolean;
  locale: Locale;
  testID?: string;
}

/**
 * Displays counted balance vs calculated ledger balance, the signed variance,
 * and the time(s) covered. Masks amounts visually and in accessibility labels
 * whenever `showAmounts` is false.
 */
export function CheckpointAmountsCard({
  actual,
  ledger,
  variance,
  currency,
  coveredTimeLabel,
  isInterval = false,
  transactionCount,
  showAmounts,
  locale,
  testID,
}: CheckpointAmountsCardProps) {
  const m = getMessages(locale);

  const actualFormatted = formatMoney(actual, currency, { showAmounts });
  const ledgerFormatted = formatMoney(ledger, currency, { showAmounts });
  const varianceFormatted =
    variance === null
      ? showAmounts
        ? UNREADABLE_AMOUNT
        : formatMoney(null, currency, { showAmounts: false })
      : formatMoney(variance, currency, { signed: true, showAmounts });

  const a11yOptions = {
    showAmounts,
    hiddenLabel: m.financeHiddenAmount,
    unreadableLabel: m.financeUnreadableAmount,
  };

  const actualA11y = moneyAccessibilityLabel(actualFormatted, a11yOptions);
  const ledgerA11y = moneyAccessibilityLabel(ledgerFormatted, a11yOptions);
  const varianceA11y = moneyAccessibilityLabel(varianceFormatted, a11yOptions);

  const varianceTone =
    showAmounts && variance !== null
      ? checkpointVarianceTextTone(variance)
      : 'default';

  const actualTitle = isInterval
    ? m.financeCheckpointsActualDelta
    : m.financeCheckpointsActualBalance;
  const ledgerTitle = isInterval
    ? m.financeCheckpointsLedgerDelta
    : m.financeCheckpointsLedgerBalance;

  const periodSubtitle =
    isInterval && transactionCount !== undefined
      ? formatMessage(
          m.financeCheckpointsIntervalTransactions,
          { count: transactionCount },
          locale
        )
      : undefined;

  return (
    <Card padded={false} testID={testID}>
      <ListRow
        testID={testID ? `${testID}-period` : undefined}
        title={m.financeCheckpointsPeriodCovered}
        subtitle={periodSubtitle}
        value={coveredTimeLabel}
        divider
      />
      <ListRow
        testID={testID ? `${testID}-actual` : undefined}
        title={actualTitle}
        accessibilityLabel={`${actualTitle}, ${actualA11y}`}
        trailing={
          <View style={styles.amountTrailing}>
            <Text
              variant="numeric"
              accessibilityLabel={actualA11y}
              testID={testID ? `${testID}-actual-value` : undefined}
            >
              {actualFormatted}
            </Text>
          </View>
        }
        divider
      />
      <ListRow
        testID={testID ? `${testID}-ledger` : undefined}
        title={ledgerTitle}
        accessibilityLabel={`${ledgerTitle}, ${ledgerA11y}`}
        trailing={
          <View style={styles.amountTrailing}>
            <Text
              variant="numeric"
              accessibilityLabel={ledgerA11y}
              testID={testID ? `${testID}-ledger-value` : undefined}
            >
              {ledgerFormatted}
            </Text>
          </View>
        }
        divider
      />
      <ListRow
        testID={testID ? `${testID}-variance` : undefined}
        title={m.financeCheckpointsVariance}
        accessibilityLabel={`${m.financeCheckpointsVariance}, ${varianceA11y}`}
        trailing={
          <View style={styles.amountTrailing}>
            <Text
              variant="numeric"
              tone={varianceTone}
              accessibilityLabel={varianceA11y}
              testID={testID ? `${testID}-variance-value` : undefined}
            >
              {varianceFormatted}
            </Text>
          </View>
        }
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  amountTrailing: {
    alignItems: 'flex-end',
  },
});
