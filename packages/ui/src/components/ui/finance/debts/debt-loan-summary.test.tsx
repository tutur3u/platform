import { render, screen } from '@testing-library/react';
import type { DebtLoanSummary } from '@tuturuuu/types/primitives/DebtLoan';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DebtLoanSummaryCards } from './debt-loan-summary';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const summary = {
  total_debts: 3,
  total_loans: 1,
  active_debt_count: 2,
  active_loan_count: 1,
  total_debt_remaining: 1_500_000_000,
  total_loan_remaining: 250_000,
  net_position: -1_499_750_000,
} satisfies DebtLoanSummary;

function statFor(label: string) {
  return screen.getByText(label).closest('[data-slot="finance-stat"]');
}

describe('DebtLoanSummaryCards', () => {
  beforeEach(() => {
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;Secure';
  });

  it('shows every digit of large amounts without truncating them', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(
      <DebtLoanSummaryCards summary={summary} currency="VND" locale="vi-VN" />
    );

    const debt = statFor('total_debt_remaining');
    expect(debt).toHaveTextContent(/1\.500\.000\.000/);
    const value = debt?.querySelector('.tabular-nums');
    expect(value?.className).not.toMatch(/\btruncate\b/);
    expect(statFor('active_debts')).toHaveTextContent('active_loans: 1');
  });

  it('keeps cents for currencies that have them', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(
      <DebtLoanSummaryCards
        summary={{ ...summary, total_loan_remaining: 1234.5 }}
        currency="USD"
        locale="en-US"
      />
    );

    expect(statFor('total_loan_remaining')).toHaveTextContent('$1,234.50');
  });

  it('masks amounts but keeps the counts when numbers are hidden', () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    render(
      <DebtLoanSummaryCards summary={summary} currency="VND" locale="vi-VN" />
    );

    expect(screen.getAllByText('•••••')).toHaveLength(3);
    expect(screen.queryByText(/1\.500\.000\.000/)).toBeNull();
    expect(statFor('active_debts')).toHaveTextContent('2');
  });
});
