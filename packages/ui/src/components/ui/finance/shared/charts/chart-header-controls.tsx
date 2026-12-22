'use client';

import { ChevronLeft, ChevronRight } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { Button } from '../../../button';
import { FinanceSegmentedTabs } from '../segmented-tabs';

export type IncomeExpenseViewMode = 'all' | 'income' | 'expense';

interface ChartPeriodNavigatorProps {
  canGoNext: boolean;
  label: string;
  onNextPeriod: () => void;
  onPreviousPeriod: () => void;
}

/** Previous/next period arrows around the visible range, at control height. */
export function ChartPeriodNavigator({
  canGoNext,
  label,
  onNextPeriod,
  onPreviousPeriod,
}: ChartPeriodNavigatorProps) {
  const t = useTranslations('finance-analytics');

  return (
    <div className="flex h-8 items-center gap-0.5 rounded-(--radius-segment) border border-border bg-background px-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onPreviousPeriod}
        className="size-7"
        title={t('previous-period')}
        aria-label={t('previous-period')}
      >
        <ChevronLeft className="size-4" />
      </Button>
      <span className="min-w-35 px-2 text-center text-xs tabular-nums">
        {label}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onNextPeriod}
        disabled={!canGoNext}
        className="size-7"
        title={t('next-period')}
        aria-label={t('next-period')}
      >
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}

interface IncomeExpenseChartControlsProps {
  canGoNext: boolean;
  /** Accessible name for the view tabs, usually the chart title. */
  chartLabel: string;
  onNextPeriod: () => void;
  onPreviousPeriod: () => void;
  onViewModeChange: (viewMode: IncomeExpenseViewMode) => void;
  rangeLabel: string;
  viewMode: IncomeExpenseViewMode;
}

/** Period navigation and the All/Income/Expense tabs. */
export function IncomeExpenseChartControls({
  canGoNext,
  chartLabel,
  onNextPeriod,
  onPreviousPeriod,
  onViewModeChange,
  rangeLabel,
  viewMode,
}: IncomeExpenseChartControlsProps) {
  const t = useTranslations('transaction-data-table');

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ChartPeriodNavigator
        canGoNext={canGoNext}
        label={rangeLabel}
        onNextPeriod={onNextPeriod}
        onPreviousPeriod={onPreviousPeriod}
      />
      <FinanceSegmentedTabs
        value={viewMode}
        onValueChange={onViewModeChange}
        label={chartLabel}
        triggerClassName="text-xs"
        options={[
          { value: 'all', label: t('all') },
          { value: 'income', label: t('income') },
          { value: 'expense', label: t('expense') },
        ]}
      />
    </div>
  );
}
