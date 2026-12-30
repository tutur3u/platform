import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Button, Card, Text, useTheme, type BadgeTone } from '../../ui';
import { MASKED_AMOUNT } from './financeHelpers';
import type { FinanceDebtItem, FinanceDebtStatus } from './types';

function statusBadge(
  status: FinanceDebtStatus,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'paid':
      return { label: m.financeDebtStatusPaid, tone: 'green' };
    case 'defaulted':
      return { label: m.financeDebtStatusDefaulted, tone: 'destructive' };
    case 'cancelled':
      return { label: m.financeDebtStatusCancelled, tone: 'neutral' };
    default:
      return { label: m.financeDebtStatusActive, tone: 'blue' };
  }
}

export interface FinanceDebtCardProps {
  debt: FinanceDebtItem;
  locale: Locale;
  showAmounts: boolean;
  canManage: boolean;
  mutationLocked: boolean;
  onMarkPaid?: (debtId: string) => void;
  onEdit?: (debt: FinanceDebtItem) => void;
  onDelete?: (debt: FinanceDebtItem) => void;
}

export function FinanceDebtCard({
  debt,
  locale,
  showAmounts,
  canManage,
  mutationLocked,
  onMarkPaid,
  onEdit,
  onDelete,
}: FinanceDebtCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);
  const badge = statusBadge(debt.status, m);
  const pct = Math.max(0, Math.min(100, debt.repaidPercent));
  const repaidText = formatMessage(
    m.financeDebtRepaid,
    { percent: Math.round(pct) },
    locale
  );

  return (
    <Card testID={`finance-debt-${debt.id}`}>
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.row, { gap: theme.space['2'] }]}>
          <View style={styles.flex}>
            <Text variant="ui" numberOfLines={1}>
              {debt.name}
            </Text>
            {debt.counterparty ? (
              <Text variant="small" tone="muted">
                {debt.counterparty}
              </Text>
            ) : null}
          </View>
          <Badge
            label={
              debt.type === 'debt'
                ? m.financeDebtTypeDebt
                : m.financeDebtTypeLoan
            }
            tone={debt.type === 'debt' ? 'orange' : 'teal'}
          />
          <Badge label={badge.label} tone={badge.tone} />
        </View>

        <View style={styles.rowBetween}>
          <Text variant="small" tone="muted">
            {`${m.financeDebtPrincipal}: ${mask(debt.principalLabel)}`}
          </Text>
          <Text variant="ui-sm">
            {`${m.financeDebtRemaining}: ${mask(debt.remainingLabel)}`}
          </Text>
        </View>

        <View style={styles.rowBetween}>
          <Text
            variant="small"
            tone="muted"
            testID={`finance-debt-paid-${debt.id}`}
          >
            {`${m.financeDebtAmountPaid}: ${mask(debt.paidLabel)}`}
          </Text>
          {debt.interestPaidLabel ? (
            <Text
              variant="small"
              tone="muted"
              testID={`finance-debt-interest-paid-${debt.id}`}
            >
              {`${m.financeDebtInterestPaid}: ${mask(debt.interestPaidLabel)}`}
            </Text>
          ) : null}
        </View>

        <View
          testID={`finance-debt-progress-${debt.id}`}
          accessibilityRole="progressbar"
          accessibilityLabel={repaidText}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
          style={[
            styles.progressTrack,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${pct}%`,
                backgroundColor: theme.colors.primary,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </View>

        <View style={styles.rowBetween}>
          <Text variant="small" tone="muted">
            {repaidText}
          </Text>
          {debt.dueDateLabel ? (
            <Text
              variant="small"
              tone={debt.isOverdue ? 'destructive' : 'muted'}
            >
              {debt.isOverdue
                ? `${m.financeDebtOverdue} · ${debt.dueDateLabel}`
                : formatMessage(
                    m.financeDebtDueOn,
                    { date: debt.dueDateLabel },
                    locale
                  )}
            </Text>
          ) : (
            <Text variant="small" tone="muted">
              {m.financeDebtNoDueDate}
            </Text>
          )}
        </View>

        {canManage ? (
          <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
            {debt.status === 'active' && onMarkPaid ? (
              <Button
                testID={`finance-debt-mark-paid-${debt.id}`}
                label={m.financeDebtMarkPaid}
                size="sm"
                variant="secondary"
                disabled={mutationLocked}
                onPress={() => onMarkPaid(debt.id)}
              />
            ) : null}
            {onEdit ? (
              <Button
                testID={`finance-debt-edit-${debt.id}`}
                label={m.commonEdit}
                size="sm"
                variant="outline"
                onPress={() => onEdit(debt)}
              />
            ) : null}
            {onDelete ? (
              <Button
                testID={`finance-debt-delete-${debt.id}`}
                label={m.commonDelete}
                size="sm"
                variant="destructive"
                disabled={mutationLocked}
                onPress={() => onDelete(debt)}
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
  progressTrack: { height: 8, overflow: 'hidden' },
  progressFill: { height: 8 },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
  },
});
