'use client';

import { CircleAlert, PiggyBank, Scale, Wallet } from '@tuturuuu/icons';
import type { FinanceBudget } from '@tuturuuu/types';
import { useTranslations } from 'next-intl';
import { FinanceStat } from '../shared/finance-page';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';

interface BudgetsSummaryProps {
  budgets: FinanceBudget[];
  currency: string;
  locale: string;
}

/** Totals across the listed budgets, in the workspace currency. */
export function BudgetsSummary({
  budgets,
  currency,
  locale,
}: BudgetsSummaryProps) {
  const t = useTranslations('finance-budgets');
  const { isConfidential: areNumbersHidden } =
    useFinanceConfidentialVisibility();
  const format = (amount: number) =>
    areNumbersHidden
      ? FINANCE_HIDDEN_AMOUNT
      : new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          maximumFractionDigits: 0,
        }).format(amount);

  const totalAmount = budgets.reduce((sum, b) => sum + Number(b.amount), 0);
  const totalSpent = budgets.reduce((sum, b) => sum + Number(b.spent), 0);
  const remaining = totalAmount - totalSpent;
  const overBudgetCount = budgets.filter(
    (b) => Number(b.spent) > Number(b.amount)
  ).length;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <FinanceStat
        label={t('budget_amount')}
        value={format(totalAmount)}
        icon={<PiggyBank />}
      />
      <FinanceStat
        label={t('spent')}
        value={format(totalSpent)}
        icon={<Wallet />}
      />
      <FinanceStat
        label={t('remaining')}
        value={format(remaining)}
        icon={<Scale />}
        tone={
          areNumbersHidden ? 'neutral' : remaining < 0 ? 'negative' : 'positive'
        }
      />
      <FinanceStat
        label={t('over_budget')}
        value={overBudgetCount}
        tone={overBudgetCount > 0 ? 'negative' : 'neutral'}
        icon={<CircleAlert />}
      />
    </div>
  );
}
