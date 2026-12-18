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

    render(<BudgetsSummary budgets={budgets} currency="USD" locale="en-US" />);

    expect(statFor('budget_amount')).toHaveTextContent('$1,800');
    expect(statFor('spent')).toHaveTextContent('$1,250');
    expect(statFor('remaining')).toHaveTextContent('$550');
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'positive');
    expect(statFor('over_budget')).toHaveTextContent('1');
    expect(statFor('over_budget')).toHaveAttribute('data-tone', 'negative');
  });

  it('marks a negative remaining total', () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(
      <BudgetsSummary budgets={[budgets[1]!]} currency="USD" locale="en-US" />
    );

    expect(statFor('remaining')).toHaveTextContent('-$200');
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'negative');
  });

  it('masks amounts but keeps the over-budget count when numbers are hidden', () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    render(<BudgetsSummary budgets={budgets} currency="USD" locale="en-US" />);

    expect(screen.getAllByText('•••••')).toHaveLength(3);
    expect(screen.queryByText(/\$1,800/)).toBeNull();
    expect(statFor('remaining')).toHaveAttribute('data-tone', 'neutral');
    expect(statFor('over_budget')).toHaveTextContent('1');
  });
});
