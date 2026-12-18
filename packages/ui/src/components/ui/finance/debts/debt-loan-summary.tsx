'use client';

import { Scale, TrendingDown, TrendingUp, Users } from '@tuturuuu/icons';
import type { DebtLoanSummary } from '@tuturuuu/types/primitives/DebtLoan';
import { getCurrencyLocale } from '@tuturuuu/utils/currencies';
import { useTranslations } from 'next-intl';
import { useFinanceHref } from '../finance-route-context';
import { FinanceStat } from '../shared/finance-page';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';

interface Props {
  summary: DebtLoanSummary;
  currency?: string;
  locale?: string;
  wsId?: string;
}

export function DebtLoanSummaryCards({
  summary,
  currency = 'USD',
  locale = getCurrencyLocale(currency),
  wsId,
}: Props) {
  const t = useTranslations('ws-debt-loan');
  const financeHref = useFinanceHref();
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
  const debtsHref = wsId ? `/${wsId}${financeHref('/debts')}` : undefined;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <FinanceStat
        label={t('total_debt_remaining')}
        value={format(summary.total_debt_remaining)}
        icon={<TrendingDown />}
        tone="negative"
        href={debtsHref ? `${debtsHref}?type=debt` : undefined}
      />
      <FinanceStat
        label={t('total_loan_remaining')}
        value={format(summary.total_loan_remaining)}
        icon={<TrendingUp />}
        tone="positive"
        href={debtsHref ? `${debtsHref}?type=loan` : undefined}
      />
      <FinanceStat
        label={t('net_position')}
        value={format(summary.net_position)}
        icon={<Scale />}
        tone={summary.net_position >= 0 ? 'positive' : 'negative'}
      />
      <FinanceStat
        label={t('active_debts')}
        value={summary.active_debt_count}
        icon={<Users />}
        detail={`${summary.active_loan_count} ${t('active_loans')}`}
      />
    </div>
  );
}
