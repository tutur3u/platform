'use client';

import { useQuery } from '@tanstack/react-query';
import {
  type FinanceIncomeExpenseSummary,
  listFinanceIncomeExpenseSummary,
} from '@tuturuuu/internal-api/finance';
import { cn } from '@tuturuuu/utils/format';
import { getBrowserTimezone } from '@tuturuuu/utils/timezone';
import { useTranslations } from 'next-intl';
import { useAnalyticsFilters } from '../../../../hooks/use-analytics-filters';
import { Badge } from '../../badge';
import { Skeleton } from '../../skeleton';
import { CategoryBreakdownChart } from '../shared/charts/category-breakdown-chart';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
  useFinanceIncludeConfidential,
} from '../shared/use-finance-confidential-visibility';
import { FinancePageHeader, FinancePanel } from '../shared/finance-page';
import { AnalyticsDateControls } from './analytics-date-controls';
import { BalanceTrendChart } from './balance-trend-chart';
import { IncomeExpenseChart } from './income-expense-chart';
import { InventoryProviderSummary } from './inventory-provider-summary';

interface AnalyticsPageProps {
  canManageFinance?: boolean;
  wsId: string;
  /** Currency the workspace shows amounts in by default */
  currency?: string;
  /** Currency the totals are added in, when it is known */
  reportCurrency?: string;
}

export default function AnalyticsPage({
  canManageFinance = false,
  wsId,
  currency = 'USD',
  reportCurrency: pageReportCurrency = currency,
}: AnalyticsPageProps) {
  const t = useTranslations('finance-analytics');
  const filters = useAnalyticsFilters({ preset: '30d' });
  const { includeConfidential } = useFinanceIncludeConfidential();
  const summaryInterval = filters.interval === 'monthly' ? 'monthly' : 'daily';

  const {
    data: incomeExpenseSummary,
    isLoading: isSummaryLoading,
    error: summaryError,
  } = useQuery({
    queryKey: [
      'analytics-income-expense-summary',
      wsId,
      summaryInterval,
      filters.apiDateRange.startDate,
      filters.apiDateRange.endDate,
      includeConfidential,
    ],
    queryFn: () =>
      listFinanceIncomeExpenseSummary(wsId, {
        endDate: filters.apiDateRange.endDate,
        includeConfidential,
        interval: summaryInterval,
        startDate: filters.apiDateRange.startDate,
        timezone: getBrowserTimezone(),
      }),
    staleTime: 30_000,
  });

  const reportCurrency = incomeExpenseSummary?.currency ?? pageReportCurrency;
  const incomeExpenseChartData = (incomeExpenseSummary?.data ?? []).map(
    (item) => ({
      day: item.period,
      total_expense: item.total_expense,
      total_income: item.total_income,
    })
  );
  const presetDisplayLabels = {
    '7d': t('last-7-days'),
    '30d': t('last-30-days'),
    'this-month': t('this-month'),
    'last-month': t('last-month'),
    'this-quarter': t('this-quarter'),
    'this-year': t('this-year'),
    all: t('all-time'),
  } satisfies Record<typeof filters.preset, string>;
  const displayRange =
    filters.preset === 'all'
      ? filters.displayRange === 'All time'
        ? t('all-time')
        : filters.displayRange
      : presetDisplayLabels[filters.preset];

  return (
    <div className="space-y-6">
      <FinancePageHeader
        title={t('title')}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t('description')}</span>
            <Badge variant="secondary">{reportCurrency}</Badge>
          </span>
        }
      />

      <FinancePanel>
        <AnalyticsDateControls
          preset={filters.preset}
          interval={filters.interval}
          onPresetChange={filters.setPreset}
          onIntervalChange={filters.setInterval}
          displayRange={displayRange}
        />
      </FinancePanel>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <InventoryProviderSummary
          canManageFinance={canManageFinance}
          currency={currency}
          // Inventory filters by exact moments, not calendar dates.
          endDate={filters.dateRange.endDate}
          startDate={filters.dateRange.startDate}
          wsId={wsId}
        />
        <IncomeExpenseChart
          data={incomeExpenseChartData}
          isLoading={isSummaryLoading}
          error={summaryError}
          currency={reportCurrency}
          title={t('income-vs-expense')}
          interval={filters.interval}
        />

        {/* Category Breakdown Chart */}
        <CategoryBreakdownChart
          wsId={wsId}
          currency={reportCurrency}
          includeConfidential={includeConfidential}
        />

        {/* Balance Trend Chart */}
        <BalanceTrendChart
          wsId={wsId}
          currency={reportCurrency}
          startDate={filters.apiDateRange.startDate}
          endDate={filters.apiDateRange.endDate}
          includeConfidential={includeConfidential}
          title={t('balance-trend')}
        />

        {/* Spending Trends Summary Card */}
        <SpendingTrendsSummary
          summary={incomeExpenseSummary}
          isLoading={isSummaryLoading}
          error={summaryError}
          currency={reportCurrency}
        />
      </div>
    </div>
  );
}

interface SpendingTrendsSummaryProps {
  summary?: FinanceIncomeExpenseSummary;
  isLoading: boolean;
  error?: Error | null;
  currency: string;
}

function SpendingTrendsSummary({
  summary,
  isLoading,
  error,
  currency,
}: SpendingTrendsSummaryProps) {
  const t = useTranslations('finance-analytics');
  const { isConfidential: shouldHideAmounts } =
    useFinanceConfidentialVisibility();
  const locale = currency === 'VND' ? 'vi-VN' : 'en-US';

  const formatValue = (value: number) => {
    const amount = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
    return summary?.is_estimated ? `≈ ${amount}` : amount;
  };

  const totalIncome = summary?.total_income ?? 0;
  const totalExpense = summary?.total_expense ?? 0;
  const averageIncome = summary?.average_income ?? 0;
  const averageExpense = summary?.average_expense ?? 0;
  const netTotal = summary?.net_total ?? 0;

  const hiddenOr = (value: number) =>
    shouldHideAmounts ? FINANCE_HIDDEN_AMOUNT : formatValue(value);

  if (isLoading) {
    return (
      <FinancePanel title={t('spending-trends')}>
        <div className="space-y-3">
          <Skeleton className="h-10 w-1/2" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      </FinancePanel>
    );
  }

  if (error) {
    return (
      <FinancePanel title={t('spending-trends')}>
        <div className="flex h-50 items-center justify-center">
          <p className="text-muted-foreground text-sm">
            {error.message || t('failed-to-load-data')}
          </p>
        </div>
      </FinancePanel>
    );
  }

  return (
    <FinancePanel title={t('spending-trends')}>
      <div className="space-y-1">
        <p className="font-semibold text-muted-foreground text-xs">
          {t('net-total')}
        </p>
        <p
          className={cn(
            'font-extrabold text-3xl tabular-nums tracking-tight',
            shouldHideAmounts
              ? 'text-muted-foreground'
              : netTotal >= 0
                ? 'text-dynamic-green'
                : 'text-dynamic-red'
          )}
        >
          {hiddenOr(netTotal)}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-secondary p-3">
          <p className="text-muted-foreground text-xs">{t('total-income')}</p>
          <p className="truncate font-bold text-dynamic-green tabular-nums">
            {hiddenOr(totalIncome)}
          </p>
        </div>
        <div className="rounded-lg bg-secondary p-3">
          <p className="text-muted-foreground text-xs">{t('total-expense')}</p>
          <p className="truncate font-bold text-dynamic-red tabular-nums">
            {hiddenOr(totalExpense)}
          </p>
        </div>
      </div>
      <dl className="divide-y divide-border/70 text-sm">
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-muted-foreground">{t('daily-avg-income')}</dt>
          <dd className="font-medium tabular-nums">
            {hiddenOr(averageIncome)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-muted-foreground">{t('daily-avg-expense')}</dt>
          <dd className="font-medium tabular-nums">
            {hiddenOr(averageExpense)}
          </dd>
        </div>
      </dl>
    </FinancePanel>
  );
}
