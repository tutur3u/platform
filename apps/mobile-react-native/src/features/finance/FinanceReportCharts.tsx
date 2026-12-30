import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  formatMinorMoney,
  MASKED_AMOUNT,
  moneyAccessibilityLabel,
} from '../../logic/finance/decimal';
import { Card, ListRow, Section, Text, useTheme } from '../../ui';
import type {
  FinanceReportBucketBar,
  FinanceReportCategoryTotal,
  FinanceReportMovementPoint,
  FinanceWalletReportModel,
} from './reportTypes';

export interface FinanceReportFlowCardProps {
  report: FinanceWalletReportModel;
  showAmounts: boolean;
  locale: Locale;
}

export function FinanceReportFlowCard({
  report,
  showAmounts,
  locale,
}: FinanceReportFlowCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const incomeText = formatMinorMoney(report.incomeMinor, report.currency, {
    signed: true,
    approximate: report.converted,
    showAmounts,
  });
  const expenseText = formatMinorMoney(
    report.expenseMinor > 0n ? -report.expenseMinor : 0n,
    report.currency,
    {
      signed: true,
      approximate: report.converted,
      showAmounts,
    }
  );
  const netText = formatMinorMoney(report.netMinor, report.currency, {
    signed: true,
    approximate: report.converted,
    showAmounts,
  });

  const a11yOptions = {
    showAmounts,
    hiddenLabel: m.financeHiddenAmount,
    unreadableLabel: m.financeUnreadableAmount,
  };

  return (
    <Card testID="finance-report-flow-card">
      <View style={{ gap: theme.space['3'] }}>
        <View style={[styles.summaryRow, { gap: theme.space['2'] }]}>
          <View style={styles.summaryColumn}>
            <Text variant="small" tone="muted" numberOfLines={1}>
              {m.financeIncome}
            </Text>
            <Text
              testID="finance-report-income"
              variant="numeric"
              tone={report.incomeMinor > 0n ? 'green' : 'default'}
              accessibilityLabel={
                showAmounts
                  ? `${m.financeIncome} ${moneyAccessibilityLabel(incomeText, a11yOptions)}`
                  : m.financeHiddenAmount
              }
            >
              {incomeText}
            </Text>
          </View>

          <View style={styles.summaryColumn}>
            <Text variant="small" tone="muted" numberOfLines={1}>
              {m.financeExpense}
            </Text>
            <Text
              testID="finance-report-expense"
              variant="numeric"
              tone="destructive"
              accessibilityLabel={
                showAmounts
                  ? `${m.financeExpense} ${moneyAccessibilityLabel(expenseText, a11yOptions)}`
                  : m.financeHiddenAmount
              }
            >
              {expenseText}
            </Text>
          </View>

          <View style={styles.summaryColumn}>
            <Text variant="small" tone="muted" numberOfLines={1}>
              {m.financeNet}
            </Text>
            <Text
              testID="finance-report-net"
              variant="numeric"
              tone={
                report.netMinor > 0n
                  ? 'green'
                  : report.netMinor < 0n
                    ? 'destructive'
                    : 'default'
              }
              accessibilityLabel={
                showAmounts
                  ? `${m.financeNet} ${moneyAccessibilityLabel(netText, a11yOptions)}`
                  : m.financeHiddenAmount
              }
            >
              {netText}
            </Text>
          </View>
        </View>

        {showAmounts ? (
          <FinanceReportPeriodBars
            buckets={report.buckets}
            showAmounts={showAmounts}
            locale={locale}
          />
        ) : null}
      </View>
    </Card>
  );
}

export interface FinanceReportPeriodBarsProps {
  buckets: readonly FinanceReportBucketBar[];
  showAmounts: boolean;
  locale: Locale;
}

/**
 * Per-bucket income (above baseline) and expense (below baseline) bar pairs.
 * When `showAmounts` is false, draws flat uniform stubs with hidden accessibility
 * labels so relative sizes are never leaked.
 */
export function FinanceReportPeriodBars({
  buckets,
  showAmounts,
  locale,
}: FinanceReportPeriodBarsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (buckets.length === 0) return null;

  return (
    <View
      testID="finance-report-period-bars"
      accessible
      accessibilityLabel={
        showAmounts ? m.financePeriodChart : m.financeHiddenAmount
      }
      style={[styles.barsContainer, { borderColor: theme.colors.border }]}
    >
      <View
        style={[styles.baseline, { backgroundColor: theme.colors.border }]}
      />
      <View style={[styles.barsRow, { gap: buckets.length > 14 ? 2 : 4 }]}>
        {buckets.map((bucket) => {
          const upHeight = showAmounts
            ? Math.round((bucket.incomePercent / 100) * 26)
            : 2;
          const downHeight = showAmounts
            ? Math.round((bucket.expensePercent / 100) * 26)
            : 2;
          return (
            <View key={bucket.index} style={styles.barSlot}>
              <View style={styles.barHalfTop}>
                {showAmounts && bucket.incomeMinor > 0n ? (
                  <View
                    testID={`finance-report-bar-in-${bucket.index}`}
                    style={[
                      styles.barFill,
                      {
                        height: Math.max(2, upHeight),
                        backgroundColor: theme.hues.green.fill,
                        borderRadius: theme.radius.sm,
                      },
                    ]}
                  />
                ) : !showAmounts ? (
                  <View
                    style={[
                      styles.barStub,
                      { backgroundColor: theme.colors.surfaceSunken },
                    ]}
                  />
                ) : null}
              </View>
              <View style={styles.barHalfBottom}>
                {showAmounts && bucket.expenseMinor > 0n ? (
                  <View
                    testID={`finance-report-bar-out-${bucket.index}`}
                    style={[
                      styles.barFill,
                      {
                        height: Math.max(2, downHeight),
                        backgroundColor: theme.hues.red.fill,
                        borderRadius: theme.radius.sm,
                      },
                    ]}
                  />
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export interface FinanceReportMovementCardProps {
  movement: readonly FinanceReportMovementPoint[];
  startDateLabel: string;
  currency: string;
  converted: boolean;
  showAmounts: boolean;
  locale: Locale;
}

export function FinanceReportMovementCard({
  movement,
  startDateLabel,
  currency,
  converted,
  showAmounts,
  locale,
}: FinanceReportMovementCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!showAmounts || movement.length === 0) return null;

  const last = movement[movement.length - 1]!;
  const lastText = formatMinorMoney(last.minor, currency, {
    approximate: converted,
    showAmounts,
  });

  return (
    <Card testID="finance-report-movement-card" padded={false}>
      <ListRow
        title={m.financeReportNetMovement}
        subtitle={startDateLabel}
        trailing={
          <Text
            testID="finance-report-movement-value"
            variant="numeric"
            accessibilityLabel={showAmounts ? lastText : m.financeHiddenAmount}
          >
            {lastText}
          </Text>
        }
        divider
      />
      <View
        testID="finance-report-movement-sparkline"
        accessible
        accessibilityLabel={
          showAmounts
            ? `${m.financeReportNetMovement} ${lastText}`
            : m.financeHiddenAmount
        }
        style={[
          styles.sparklineWrap,
          {
            paddingHorizontal: theme.space['4'],
            paddingVertical: theme.space['3'],
            gap: movement.length > 14 ? 2 : 4,
          },
        ]}
      >
        {movement.map((pt) => (
          <View key={pt.key} style={styles.sparkSlot}>
            <View
              style={[
                styles.sparkBar,
                {
                  height: Math.max(4, Math.round((pt.ratioPercent / 100) * 44)),
                  backgroundColor:
                    pt.minor < 0n ? theme.hues.red.fill : theme.hues.blue.fill,
                  borderRadius: theme.radius.sm,
                },
              ]}
            />
          </View>
        ))}
      </View>
    </Card>
  );
}

export interface FinanceReportCategoryCardProps {
  kindLabel: string;
  categories: readonly FinanceReportCategoryTotal[];
  converted: boolean;
  showAmounts: boolean;
  locale: Locale;
  testID: string;
}

export function FinanceReportCategoryCard({
  kindLabel,
  categories,
  converted,
  showAmounts,
  locale,
  testID,
}: FinanceReportCategoryCardProps) {
  const m = getMessages(locale);

  if (categories.length === 0) return null;

  const title = formatMessage(
    m.financeReportByCategory,
    { kind: kindLabel },
    locale
  );

  return (
    <Section title={title}>
      <View testID={testID}>
        {categories.map((category, index) => {
          const amountText = showAmounts
            ? formatMinorMoney(category.minor, category.currency, {
                approximate: converted,
                showAmounts: true,
              })
            : MASKED_AMOUNT;
          const rowTitle = category.name ?? m.financeReportUncategorized;
          return (
            <ListRow
              key={`${category.id ?? 'uncat'}-${index}`}
              testID={`${testID}-row-${index}`}
              title={rowTitle}
              divider={index < categories.length - 1}
              trailing={
                <Text
                  variant="numeric"
                  accessibilityLabel={
                    showAmounts ? amountText : m.financeHiddenAmount
                  }
                >
                  {amountText}
                </Text>
              }
            />
          );
        })}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  summaryColumn: {
    flex: 1,
    gap: 2,
  },
  barsContainer: {
    height: 64,
    justifyContent: 'center',
    position: 'relative',
  },
  baseline: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 32,
    height: 1,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 64,
  },
  barSlot: {
    flex: 1,
    height: 64,
  },
  barHalfTop: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 1,
  },
  barHalfBottom: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingTop: 1,
  },
  barFill: {
    width: '75%',
    maxWidth: 10,
  },
  barStub: {
    width: '75%',
    maxWidth: 10,
    height: 2,
  },
  sparklineWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 68,
  },
  sparkSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    height: 44,
  },
  sparkBar: {
    width: '75%',
    maxWidth: 10,
  },
});
