import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Button, Card, Text, useTheme } from '../../ui';
import { MASKED_AMOUNT } from './financeHelpers';
import type {
  FinanceRecurringFrequency,
  FinanceRecurringItem,
  FinanceRecurringSummary,
} from './types';

export interface FinanceRecurringSummaryCardProps {
  summary: FinanceRecurringSummary;
  locale: Locale;
  showAmounts: boolean;
}

export function FinanceRecurringSummaryCard({
  summary,
  locale,
  showAmounts,
}: FinanceRecurringSummaryCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);

  return (
    <Card testID="finance-recurring-summary">
      <View style={[styles.rowBetween, { gap: theme.space['3'] }]}>
        <View style={styles.flex}>
          <Text variant="small" tone="muted">
            {m.financeRecurringExpectedIn}
          </Text>
          <Text variant="ui" tone="green">
            {mask(summary.expectedInLabel)}
          </Text>
        </View>
        <View style={styles.flex}>
          <Text variant="small" tone="muted">
            {m.financeRecurringExpectedOut}
          </Text>
          <Text variant="ui" tone="destructive">
            {mask(summary.expectedOutLabel)}
          </Text>
        </View>
      </View>
    </Card>
  );
}

export interface FinanceRecurringCardProps {
  rule: FinanceRecurringItem;
  locale: Locale;
  showAmounts: boolean;
  canManage: boolean;
  deleteLocked: boolean;
  frequencyLabels: Record<FinanceRecurringFrequency, string>;
  onEdit?: (rule: FinanceRecurringItem) => void;
  onDelete?: (rule: FinanceRecurringItem) => void;
}

export function FinanceRecurringCard({
  rule,
  locale,
  showAmounts,
  canManage,
  deleteLocked,
  frequencyLabels,
  onEdit,
  onDelete,
}: FinanceRecurringCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);

  return (
    <Card testID={`finance-recurring-${rule.id}`}>
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.row, { gap: theme.space['2'] }]}>
          <View style={styles.flex}>
            <Text variant="ui" numberOfLines={1}>
              {rule.name}
            </Text>
            <Text variant="small" tone="muted">
              {[
                frequencyLabels[rule.frequency],
                rule.walletName,
                rule.categoryName,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          <Text variant="ui-sm" tone={rule.isExpense ? 'destructive' : 'green'}>
            {mask(rule.amountLabel)}
          </Text>
        </View>

        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text variant="small" tone="muted">
            {rule.nextDateLabel
              ? formatMessage(
                  m.financeRecurringNext,
                  { date: rule.nextDateLabel },
                  locale
                )
              : formatMessage(
                  m.financeRecurringStartDate,
                  { date: rule.startDateLabel },
                  locale
                )}
          </Text>
          {!rule.isActive ? (
            <Badge label={m.financeRecurringInactive} tone="neutral" />
          ) : null}
        </View>

        {canManage ? (
          <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
            {onEdit ? (
              <Button
                testID={`finance-recurring-edit-${rule.id}`}
                label={m.commonEdit}
                size="sm"
                variant="outline"
                onPress={() => onEdit(rule)}
              />
            ) : null}
            {onDelete ? (
              <Button
                testID={`finance-recurring-delete-${rule.id}`}
                label={m.commonDelete}
                size="sm"
                variant="destructive"
                disabled={deleteLocked}
                onPress={() => onDelete(rule)}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionsRow: { flexDirection: 'row', justifyContent: 'flex-end' },
});
