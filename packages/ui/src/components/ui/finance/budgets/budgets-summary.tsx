'use client';

import { CircleAlert, PiggyBank, Scale, Wallet } from '@tuturuuu/icons';
import type { FinanceBudget } from '@tuturuuu/types';
import { getCurrencyLocale } from '@tuturuuu/utils/currencies';
import { useTranslations } from 'next-intl';
import { FinanceStat } from '../shared/finance-page';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';

interface BudgetsSummaryProps {
  budgets: FinanceBudget[];
  /** For budgets whose currency the server does not name. */
  currency: string;
}

/** Totals across the listed budgets, one line per currency. */
export function BudgetsSummary({ budgets, currency }: BudgetsSummaryProps) {
  const t = useTranslations('finance-budgets');
  const { isConfidential: areNumbersHidden } =
    useFinanceConfidentialVisibility();

  const totals = new Map<string, { amount: number; spent: number }>();
  for (const budget of budgets) {
    const code = budget.currency ?? currency;
    const total = totals.get(code) ?? { amount: 0, spent: 0 };
    total.amount += Number(budget.amount);
    total.spent += Number(budget.spent);
    totals.set(code, total);
  }
  const rows = [...totals].map(([code, { amount, spent }]) => ({
    amount,
    code,
    remaining: amount - spent,
    spent,
  }));
  const format = (key: 'amount' | 'remaining' | 'spent') =>
    areNumbersHidden
      ? FINANCE_HIDDEN_AMOUNT
      : rows.map(({ code, [key]: value }) => (
          <div key={code}>
            {new Intl.NumberFormat(getCurrencyLocale(code), {
              style: 'currency',
              currency: code,
            }).format(value)}
          </div>
        ));
  const isOver = rows.some(({ remaining }) => remaining < 0);
  const overBudgetCount = budgets.filter(
    (b) => Number(b.spent) > Number(b.amount)
  ).length;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <FinanceStat
        label={t('budget_amount')}
        value={format('amount')}
        icon={<PiggyBank />}
      />
      <FinanceStat
        label={t('spent')}
        detail={
          budgets.some((budget) => budget.is_incomplete)
            ? t('incomplete')
            : undefined
        }
        value={format('spent')}
        icon={<Wallet />}
      />
      <FinanceStat
        label={t('remaining')}
        value={format('remaining')}
        icon={<Scale />}
        tone={areNumbersHidden ? 'neutral' : isOver ? 'negative' : 'positive'}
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
