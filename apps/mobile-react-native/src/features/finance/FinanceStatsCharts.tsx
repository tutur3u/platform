import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Card, EmptyState, Section, Tabs, Text, useTheme } from '../../ui';
import { formatMoney, MASKED_AMOUNT } from '../../logic/finance/decimal';
import type {
  FinanceCategoryBreakdownRow,
  FinanceCategoryKind,
  FinanceStatsSummary,
} from './types';

function trendPoints(trend: FinanceStatsSummary['trend']) {
  if (!('data' in trend)) return trend;
  const { currency, data } = trend;
  if (!currency) return [];
  const peak = data.reduce(
    (max, point) => Math.max(max, Math.abs(point.balance)),
    0
  );
  return data.map(({ date, balance }) => ({
    key: date,
    label: date,
    balanceLabel: formatMoney(balance, currency),
    ratioPercent: peak ? (Math.abs(balance) / peak) * 100 : 0,
  }));
}

export interface FinanceStatsTrendSectionProps {
  locale: Locale;
  showAmounts: boolean;
  trend: FinanceStatsSummary['trend'];
}

export function FinanceStatsTrendSection({
  locale,
  showAmounts,
  trend,
}: FinanceStatsTrendSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);

  if ('data' in trend && trend.hasSeveralCurrencies) {
    return (
      <Section title={m.financeAnalyticsBalanceTrend}>
        <Card testID="finance-stats-trend-currencies">
          <Text tone="muted">{m.financeAnalyticsSeveralCurrencies}</Text>
        </Card>
      </Section>
    );
  }
  const points = trendPoints(trend);
  if (points.length === 0) return null;

  return (
    <Section title={m.financeAnalyticsBalanceTrend}>
      <Card testID="finance-stats-trend">
        <View style={{ gap: theme.space['2'] }}>
          {points.map((pt) => {
            const pct = Math.max(4, Math.min(100, pt.ratioPercent));
            return (
              <View key={pt.key} style={{ gap: theme.space['1'] }}>
                <View style={styles.rowBetween}>
                  <Text variant="small" tone="muted">
                    {pt.label}
                  </Text>
                  <Text variant="numeric">{mask(pt.balanceLabel)}</Text>
                </View>
                <View
                  accessibilityRole="progressbar"
                  accessibilityLabel={pt.label}
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: Math.round(pct),
                  }}
                  style={[
                    styles.track,
                    {
                      backgroundColor: theme.colors.surfaceSunken,
                      borderRadius: theme.radius.full,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${pct}%`,
                        backgroundColor: theme.colors.primary,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </View>
      </Card>
    </Section>
  );
}

export interface FinanceStatsCategorySectionProps {
  locale: Locale;
  showAmounts: boolean;
  activeCategoryKind: FinanceCategoryKind;
  categories: readonly FinanceCategoryBreakdownRow[];
  onCategoryKindChange: (kind: FinanceCategoryKind) => void;
}

export function FinanceStatsCategorySection({
  locale,
  showAmounts,
  activeCategoryKind,
  categories,
  onCategoryKindChange,
}: FinanceStatsCategorySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);

  return (
    <Section title={m.financeAnalyticsByCategory}>
      <View style={{ gap: theme.space['3'] }}>
        <Tabs<FinanceCategoryKind>
          testID="finance-stats-category-kind-tabs"
          value={activeCategoryKind}
          onChange={onCategoryKindChange}
          items={[
            { key: 'expense', label: m.financeExpense },
            { key: 'income', label: m.financeIncome },
          ]}
        />

        {categories.length === 0 ? (
          <EmptyState
            icon="pie-chart-outline"
            title={m.financeAnalyticsNoCategories}
          />
        ) : (
          <Card testID="finance-stats-categories">
            <View style={{ gap: theme.space['3'] }}>
              {categories.map((cat) => {
                const pct = Math.max(0, Math.min(100, cat.sharePercent));
                return (
                  <View key={cat.id} style={{ gap: theme.space['1'] }}>
                    <View style={styles.rowBetween}>
                      <Text variant="ui-sm" style={styles.flex}>
                        {cat.name}
                      </Text>
                      <Text variant="numeric">{mask(cat.amountLabel)}</Text>
                    </View>
                    <View
                      testID={`finance-stats-category-bar-${cat.id}`}
                      accessibilityRole="progressbar"
                      accessibilityLabel={cat.name}
                      accessibilityValue={{
                        min: 0,
                        max: 100,
                        now: Math.round(pct),
                      }}
                      style={[
                        styles.track,
                        {
                          backgroundColor: theme.colors.surfaceSunken,
                          borderRadius: theme.radius.full,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.fill,
                          {
                            width: `${pct}%`,
                            backgroundColor: theme.hues[cat.tone].fill,
                            borderRadius: theme.radius.full,
                          },
                        ]}
                      />
                    </View>
                    <Text variant="small" tone="muted">
                      {formatMessage(
                        m.financeAnalyticsShare,
                        { percent: cat.sharePercent },
                        locale
                      )}
                    </Text>
                  </View>
                );
              })}
            </View>
          </Card>
        )}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  track: { height: 8, overflow: 'hidden' },
  fill: { height: 8 },
});
