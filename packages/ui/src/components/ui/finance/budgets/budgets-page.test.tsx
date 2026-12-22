import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BudgetsPage from './budgets-page';

const mocks = vi.hoisted(() => ({
  createBudget: vi.fn(async () => ({})),
  listBudgets: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createBudget: mocks.createBudget,
  deleteBudget: vi.fn(),
  listBudgets: mocks.listBudgets,
  listTransactionCategories: vi.fn(async () => []),
}));

vi.mock('../wallets/use-picker-wallets', () => ({
  usePickerWallets: () => ({ data: [], isLoading: false }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const budget = {
  alert_threshold: 80,
  amount: 100,
  id: 'budget-1',
  is_active: true,
  name: 'Travel',
  period: 'monthly',
  spent: 25,
  start_date: '2026-12-01',
};

function renderPage(searchParams = {}) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <BudgetsPage wsId="ws-1" currency="VND" searchParams={searchParams} />
    </QueryClientProvider>
  );
}

describe('BudgetsPage', () => {
  beforeEach(() => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';
  });

  it('shows budgets in the currency their spending is added in', async () => {
    mocks.listBudgets.mockResolvedValue([{ ...budget, currency: 'USD' }]);
    renderPage();

    expect(await screen.findByText('USD')).toBeInTheDocument();
    expect(screen.getAllByText(/\$100/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/₫/)).toBeNull();
  });

  it('shows every budget in its own currency', async () => {
    mocks.listBudgets.mockResolvedValue([
      { ...budget, currency: 'USD' },
      { ...budget, currency: 'VND', id: 'budget-2', name: 'Food' },
    ]);
    renderPage();

    expect(await screen.findByText('budget (USD)')).toBeInTheDocument();
    expect(screen.getByText('budget (VND)')).toBeInTheDocument();
    expect(screen.getAllByText(/\$100/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/100\s₫/).length).toBeGreaterThan(0);
  });

  it('saves a new limit in the currency the form names', async () => {
    mocks.listBudgets.mockResolvedValue([{ ...budget, currency: 'USD' }]);
    renderPage({ create: 'budget' });

    const form = within(await screen.findByRole('dialog'));
    fireEvent.change(form.getByLabelText('name'), {
      target: { value: 'Food' },
    });
    fireEvent.change(form.getByLabelText('budget_amount (VND)'), {
      target: { value: '5000000' },
    });
    fireEvent.submit(form.getByLabelText('name').closest('form')!);

    await waitFor(() =>
      expect(mocks.createBudget).toHaveBeenCalledWith(
        'ws-1',
        expect.objectContaining({ amount: 5_000_000, currency: 'VND' })
      )
    );
  });

  it('names the currency before the first budget is saved', async () => {
    mocks.listBudgets.mockResolvedValue([]);
    renderPage({ create: 'budget' });

    expect(await screen.findByLabelText('budget_amount (VND)')).toBeVisible();
    expect(screen.getByText('VND')).toBeInTheDocument();
  });

  it('uses the workspace currency while the report currency is unknown', async () => {
    mocks.listBudgets.mockResolvedValue([budget]);
    renderPage();

    // The badge shows before the budgets arrive, the amounts only after.
    expect((await screen.findAllByText(/₫/)).length).toBeGreaterThan(0);
    expect(screen.getByText('VND')).toBeInTheDocument();
  });
});
