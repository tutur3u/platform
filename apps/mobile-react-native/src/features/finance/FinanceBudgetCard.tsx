import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Banner, Button, Card, Text, useTheme } from '../../ui';
import { MASKED_AMOUNT } from './financeHelpers';
import type {
  FinanceBudgetHealth,
  FinanceBudgetItem,
  FinanceMonthlyBudgetSummary,
} from './types';

function resolveHealthPresentation(
  health: FinanceBudgetHealth,
  m: ReturnType<typeof getMessages>
): { label: string; badgeTone: 'destructive' | 'orange' | 'green' } {
  if (health === 'over') {
    return { label: m.financeBudgetOverLabel, badgeTone: 'destructive' };
  }
  if (health === 'near_limit') {
    return { label: m.financeBudgetNearLimit, badgeTone: 'orange' };
  }
  return { label: m.financeBudgetOnTrack, badgeTone: 'green' };
}

export interface FinanceMonthlyBudgetSummaryCardProps {
  summary: FinanceMonthlyBudgetSummary;
  locale: Locale;
  showAmounts: boolean;
}

export function FinanceMonthlyBudgetSummaryCard({
  summary,
  locale,
  showAmounts,
}: FinanceMonthlyBudgetSummaryCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (value: string) => (showAmounts ? value : MASKED_AMOUNT);
  const barPct = Math.max(0, Math.min(100, summary.usedPercent));
  const { label, badgeTone } = resolveHealthPresentation(summary.health, m);

  return (
    <Card testID={`finance-budget-summary-${summary.currency}`}>
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.row, { gap: theme.space['2'] }]}>
          <Text variant="ui" style={styles.flex} numberOfLines={1}>
            {formatMessage(
              m.financeMonthlyBudgetScope,
              { currency: summary.currency },
              locale
            )}
          </Text>
          <Badge label={label} tone={badgeTone} />
        </View>
        <View style={styles.rowBetween}>
          <Text variant="ui-sm">
            {`${m.financeBudgetSpent}: ${mask(summary.spentLabel)}`}
          </Text>
          <Text variant="small" tone="muted">
            {formatMessage(
              m.financeBudgetOfLimit,
              { amount: mask(summary.limitLabel) },
              locale
            )}
          </Text>
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={formatMessage(
            m.financeMonthlyBudgetScope,
            { currency: summary.currency },
            locale
          )}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(barPct) }}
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
                width: `${barPct}%`,
                backgroundColor:
                  summary.health === 'over'
                    ? theme.colors.destructive
                    : summary.health === 'near_limit'
                      ? theme.hues.orange.ink
                      : theme.colors.primary,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </View>
        {summary.hasMissingRates ? (
          <Banner title={m.financeBudgetIncomplete} tone="warning" />
        ) : null}
      </View>
    </Card>
  );
}

export interface FinanceBudgetCardProps {
  budget: FinanceBudgetItem;
  locale: Locale;
  showAmounts: boolean;
  canManage: boolean;
  deleteLocked: boolean;
  onEdit?: (budget: FinanceBudgetItem) => void;
  onDelete?: (budget: FinanceBudgetItem) => void;
}

export function FinanceBudgetCard({
  budget,
  locale,
  showAmounts,
  canManage,
  deleteLocked,
  onEdit,
  onDelete,
}: FinanceBudgetCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (value: string) => (showAmounts ? value : MASKED_AMOUNT);
  const barPct = Math.max(0, Math.min(100, budget.usedPercent));
  const { label: healthLabel, badgeTone: healthTone } =
    resolveHealthPresentation(budget.health, m);

  return (
    <Card testID={`finance-budget-${budget.id}`}>
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.row, { gap: theme.space['2'] }]}>
          <View style={styles.flex}>
            <Text variant="ui" numberOfLines={1}>
              {budget.name}
            </Text>
            <Text variant="small" tone="muted">
              {budget.periodLabel}
            </Text>
          </View>
          <Badge label={healthLabel} tone={healthTone} />
        </View>

        <View
          style={styles.rowBetween}
          accessibilityLabel={
            showAmounts
              ? `${m.financeBudgetSpent} ${budget.spentLabel}, ${formatMessage(m.financeBudgetOfLimit, { amount: budget.limitLabel }, locale)}`
              : m.financeHiddenAmount
          }
        >
          <Text variant="ui-sm">
            {`${m.financeBudgetSpent}: ${mask(budget.spentLabel)}`}
          </Text>
          <Text variant="small" tone="muted">
            {formatMessage(
              m.financeBudgetOfLimit,
              { amount: mask(budget.limitLabel) },
              locale
            )}
          </Text>
        </View>

        <View
          testID={`finance-budget-progress-${budget.id}`}
          accessibilityRole="progressbar"
          accessibilityLabel={budget.name}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(barPct) }}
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
                width: `${barPct}%`,
                backgroundColor:
                  budget.health === 'over'
                    ? theme.colors.destructive
                    : budget.health === 'near_limit'
                      ? theme.hues.orange.ink
                      : theme.colors.primary,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </View>

        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text
            variant="small"
            tone={budget.health === 'over' ? 'destructive' : 'muted'}
          >
            {budget.health === 'over'
              ? formatMessage(
                  m.financeBudgetOver,
                  { amount: mask(budget.remainingLabel) },
                  locale
                )
              : formatMessage(
                  m.financeBudgetLeft,
                  { amount: mask(budget.remainingLabel) },
                  locale
                )}
          </Text>
          {budget.daysLeft !== undefined && budget.daysLeft !== null ? (
            <Text variant="small" tone="muted">
              {formatMessage(
                m.financeBudgetDaysLeft,
                { days: budget.daysLeft },
                locale
              )}
            </Text>
          ) : null}
        </View>

        {budget.perDayLabel ? (
          <Text
            variant="small"
            tone="muted"
            testID={`finance-budget-per-day-${budget.id}`}
          >
            {`${m.financeBudgetPerDayLabel}: ${mask(budget.perDayLabel)}`}
          </Text>
        ) : null}

        {budget.hasMissingRates ? (
          <Banner title={m.financeBudgetIncomplete} tone="warning" />
        ) : null}

        {canManage ? (
          <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
            {onEdit ? (
              <Button
                testID={`finance-budget-edit-${budget.id}`}
                label={m.commonEdit}
                size="sm"
                variant="outline"
                onPress={() => onEdit(budget)}
              />
            ) : null}
            {onDelete ? (
              <Button
                testID={`finance-budget-delete-${budget.id}`}
                label={m.commonDelete}
                size="sm"
                variant="destructive"
                disabled={deleteLocked}
                onPress={() => onDelete(budget)}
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
    marginTop: 4,
  },
});
