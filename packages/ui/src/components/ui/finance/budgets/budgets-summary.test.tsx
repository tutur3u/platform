import { render, screen } from '@testing-library/react';
import type { FinanceBudget } from '@tuturuuu/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetsSummary } from './budgets-summary';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const budgets = [
  { id: 'a', amount: 1000, spent: 250 },
  { id: 'b', amount: 500, spent: 700 },
  { id: 'c', amount: 300, spent: 300 },
] as FinanceBudget[];

function statFor(label: string) {
  return screen.getByText(label).closest('[data-slot="finance-stat"]');
}

describe('BudgetsSummary', () => {
  beforeEach(() => {
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;Secure';
  });

  it('totals the budgets and counts the ones over budget', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(<BudgetsSummary budgets={budgets} currency="USD" />);

    expect(statFor('budget_amount')).toHaveTextContent('$1,800');
    expect(statFor('spent')).toHaveTextContent('$1,250');
    expect(statFor('remaining')).toHaveTextContent('$550');
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'positive');
    expect(statFor('over_budget')).toHaveTextContent('1');
    expect(statFor('over_budget')).toHaveAttribute('data-tone', 'negative');
  });

  it('never adds limits of different currencies', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(
      <BudgetsSummary
        budgets={
          [
            { id: 'a', amount: 1000, currency: 'USD', spent: 250 },
            {
              id: 'b',
              amount: 5_000_000,
              currency: 'VND',
              is_incomplete: true,
              spent: 6_000_000,
            },
          ] as FinanceBudget[]
        }
        currency="USD"
      />
    );

    expect(statFor('budget_amount')).toHaveTextContent('$1,000');
    expect(statFor('budget_amount')).toHaveTextContent(/5.000.000\s₫/);
    expect(statFor('spent')).toHaveTextContent('$250');
    expect(statFor('spent')).toHaveTextContent('incomplete');
    // One currency is over its limits, whatever the other has left.
    expect(statFor('remaining')).toHaveTextContent('$750');
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'negative');
  });

  it('marks a negative remaining total', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(<BudgetsSummary budgets={[budgets[1]!]} currency="USD" />);

    expect(statFor('remaining')).toHaveTextContent('-$200');
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'negative');
  });

  it('masks amounts but keeps the over-budget count when numbers are hidden', () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    render(<BudgetsSummary budgets={budgets} currency="USD" />);

    expect(screen.getAllByText('•••••')).toHaveLength(3);
    expect(screen.queryByText(/\$1,800/)).toBeNull();
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'neutral');
    expect(statFor('over_budget')).toHaveTextContent('1');
  });
});
