import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FinancePageHeader, FinancePanel, FinanceStat } from './finance-page';

describe('FinancePageHeader', () => {
  it('renders one page heading with description, actions and toolbar', () => {
    render(
      <FinancePageHeader
        title="Budgets"
        description="Plan spending"
        actions={<button type="button">Create</button>}
        toolbar={<span>Switch</span>}
      />
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Budgets' })
    ).toBeInTheDocument();
    expect(screen.getByText('Plan spending')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    expect(screen.getByText('Switch')).toBeInTheDocument();
  });

  it('omits the description when none is given', () => {
    const { container } = render(<FinancePageHeader title="Tags" />);

    expect(container.querySelector('p')).toBeNull();
  });
});

describe('FinancePanel', () => {
  it('renders a section heading, count and children', () => {
    render(
      <FinancePanel title="Upcoming" count={3}>
        <ul>
          <li>Row</li>
        </ul>
      </FinancePanel>
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'Upcoming' })
    ).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Row')).toBeInTheDocument();
  });

  it('renders a zero count', () => {
    render(
      <FinancePanel title="Active" count={0}>
        <p>Empty</p>
      </FinancePanel>
    );

    expect(screen.getByText('0')).toBeInTheDocument();
  });
});

describe('FinanceStat', () => {
  it('renders the label, value, detail and tone', () => {
    const { container } = render(
      <FinanceStat label="Net" value="100" detail="2 active" tone="negative" />
    );

    expect(screen.getByText('Net')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.getByText('2 active')).toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="finance-stat"]')
    ).toHaveAttribute('data-tone', 'negative');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('links the tile when an href is given', () => {
    render(<FinanceStat label="Debts" value="5" href="?type=debt" />);

    expect(screen.getByRole('link')).toHaveAttribute('href', '?type=debt');
  });
});
