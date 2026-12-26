import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Card,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { MASKED_AMOUNT } from './financeHelpers';
import {
  FinanceStatsCategorySection,
  FinanceStatsTrendSection,
} from './FinanceStatsCharts';
import type {
  FinanceCategoryKind,
  FinanceStatsPeriod,
  FinanceStatsSummary,
} from './types';

export interface FinanceStatsScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  period: FinanceStatsPeriod;
  periodHeading: string;
  summary: FinanceStatsSummary | null;
  categoryKind?: FinanceCategoryKind;
  showAmounts?: boolean;
  onCategoryKindChange?: (kind: FinanceCategoryKind) => void;
  onToggleAmounts?: () => void;
  onPeriodChange: (period: FinanceStatsPeriod) => void;
  onPreviousPeriod: () => void;
  onNextPeriod: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function FinanceStatsScreen({
  scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  period,
  periodHeading,
  summary,
  categoryKind,
  showAmounts = false,
  onCategoryKindChange,
  onToggleAmounts,
  onPeriodChange,
  onPreviousPeriod,
  onNextPeriod,
  onBack,
  onRetry,
  errorDescription,
}: FinanceStatsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [localCategoryKind, setLocalCategoryKind] =
    useState<FinanceCategoryKind>('expense');

  useEffect(() => {
    setLocalCategoryKind('expense');
  }, [scopeKey]);

  const activeCategoryKind = categoryKind ?? localCategoryKind;
  const handleCategoryKindChange = (next: FinanceCategoryKind) => {
    setLocalCategoryKind(next);
    onCategoryKindChange?.(next);
  };

  const periodTabs = useMemo(
    () => [
      { key: 'day' as const, label: m.financePeriodDay },
      { key: 'week' as const, label: m.financePeriodWeek },
      { key: 'month' as const, label: m.financeMonth },
      { key: 'year' as const, label: m.financePeriodYear },
    ],
    [m]
  );

  const displayedCategories = useMemo(() => {
    if (!summary) return [];
    if (activeCategoryKind === 'income' && summary.incomeCategories) {
      return summary.incomeCategories;
    }
    if (activeCategoryKind === 'expense' && summary.expenseCategories) {
      return summary.expenseCategories;
    }
    const hasKindTagged = summary.categories.some(
      (cat) => cat.kind !== undefined
    );
    if (hasKindTagged) {
      return summary.categories.filter(
        (cat) => (cat.kind ?? 'expense') === activeCategoryKind
      );
    }
    return summary.categories;
  }, [summary, activeCategoryKind]);

  const isNoPermission = status === 'no-permission';
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);

  return (
    <Screen
      title={m.financeAnalytics}
      subtitle={isNoPermission ? undefined : periodHeading}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && onToggleAmounts ? (
          <IconButton
            testID="finance-stats-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            variant="surface"
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={summary !== null}
        errorBanner={errorBanner}
        emptyIcon="bar-chart-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeAnalyticsNoCategories,
          errorTitle: m.financeAnalyticsErrorUnknown,
          errorDescription: errorDescription ?? m.financeAnalyticsErrorServer,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        {summary ? (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['4'],
            }}
          >
            <Tabs<FinanceStatsPeriod>
              testID="finance-stats-period-tabs"
              value={period}
              onChange={onPeriodChange}
              items={periodTabs}
            />

            <View style={[styles.navRow, { gap: theme.space['2'] }]}>
              <IconButton
                testID="finance-stats-prev"
                icon="chevron-back"
                variant="surface"
                accessibilityLabel={m.financePreviousPeriod}
                onPress={onPreviousPeriod}
              />
              <Text variant="ui" align="center" style={styles.flex}>
                {periodHeading}
              </Text>
              <IconButton
                testID="finance-stats-next"
                icon="chevron-forward"
                variant="surface"
                accessibilityLabel={m.financeNextPeriod}
                onPress={onNextPeriod}
              />
            </View>

            {summary.hasMissingRates ? (
              <Banner
                testID="finance-stats-missing-rates"
                title={m.financeReportRatesMissing}
                tone="warning"
              />
            ) : null}

            {summary.isConverted ? (
              <Banner
                testID="finance-stats-converted"
                title={m.financeReportConverted}
                tone="info"
              />
            ) : null}

            <Card testID="finance-stats-summary">
              <View style={{ gap: theme.space['3'] }}>
                <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                  <View style={styles.flex}>
                    <Text variant="small" tone="muted">
                      {m.financeIncome}
                    </Text>
                    <Text
                      testID="finance-stats-income"
                      variant="ui"
                      tone="green"
                      accessibilityLabel={
                        showAmounts
                          ? `${m.financeIncome} ${summary.incomeLabel}`
                          : m.financeHiddenAmount
                      }
                    >
                      {mask(summary.incomeLabel)}
                    </Text>
                  </View>
                  <View style={styles.flex}>
                    <Text variant="small" tone="muted">
                      {m.financeExpense}
                    </Text>
                    <Text
                      testID="finance-stats-expense"
                      variant="ui"
                      tone="destructive"
                      accessibilityLabel={
                        showAmounts
                          ? `${m.financeExpense} ${summary.expenseLabel}`
                          : m.financeHiddenAmount
                      }
                    >
                      {mask(summary.expenseLabel)}
                    </Text>
                  </View>
                </View>

                <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                  <View style={styles.flex}>
                    <Text variant="small" tone="muted">
                      {m.financeAnalyticsOpening}
                    </Text>
                    <Text variant="ui-sm">
                      {mask(summary.openingBalanceLabel)}
                    </Text>
                  </View>
                  <View style={styles.flex}>
                    <Text variant="small" tone="muted">
                      {m.financeAnalyticsClosing}
                    </Text>
                    <Text variant="ui-sm">
                      {mask(summary.closingBalanceLabel)}
                    </Text>
                  </View>
                  <View style={styles.flex}>
                    <Text variant="small" tone="muted">
                      {m.financeAnalyticsNetChange}
                    </Text>
                    <Text variant="ui-sm">{mask(summary.netChangeLabel)}</Text>
                  </View>
                </View>
              </View>
            </Card>

            <FinanceStatsTrendSection
              locale={locale}
              showAmounts={showAmounts}
              trend={summary.trend}
            />

            <FinanceStatsCategorySection
              locale={locale}
              showAmounts={showAmounts}
              activeCategoryKind={activeCategoryKind}
              categories={displayedCategories}
              onCategoryKindChange={handleCategoryKindChange}
            />
          </ScrollView>
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  navRow: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
