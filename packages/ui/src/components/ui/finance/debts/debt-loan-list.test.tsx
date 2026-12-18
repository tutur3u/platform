import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DebtLoanList } from './debt-loan-list';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('./debt-loan-card', () => ({
  DebtLoanCard: ({ debtLoan }: { debtLoan: { name: string } }) => (
    <div data-testid="debt-loan-card">{debtLoan.name}</div>
  ),
}));

describe('DebtLoanList', () => {
  it('shows the empty state with one create action', () => {
    const onCreateNew = vi.fn();
    render(<DebtLoanList debtLoans={[]} wsId="ws" onCreateNew={onCreateNew} />);

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'no_entries' })
    ).toBeInTheDocument();
    expect(screen.getByText('no_entries_description')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'create_first' }));
    expect(onCreateNew).toHaveBeenCalledTimes(1);
  });

  it('uses a custom empty message and hides the action without a handler', () => {
    render(<DebtLoanList debtLoans={[]} wsId="ws" emptyMessage="No debts" />);

    expect(
      screen.getByRole('heading', { name: 'No debts' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders one card per entry', () => {
    render(
      <DebtLoanList
        debtLoans={
          [
            { id: '1', name: 'A' },
            { id: '2', name: 'B' },
          ] as never
        }
        wsId="ws"
      />
    );

    expect(screen.getAllByTestId('debt-loan-card')).toHaveLength(2);
  });
});
