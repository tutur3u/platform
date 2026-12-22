import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  budgetsPage: vi.fn(() => null),
  loadReportCurrency: vi.fn(),
}));

vi.mock('@tuturuuu/ui/finance/budgets/budgets-page', () => ({
  default: mocks.budgetsPage,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => 'admin'),
}));
vi.mock('@/lib/report-currency', () => ({
  loadReportCurrency: mocks.loadReportCurrency,
}));
vi.mock('@/lib/workspace', () => ({
  getFinanceWorkspaceContext: async () => ({ currency: 'VND', wsId: 'ws-1' }),
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn() }));
vi.mock('next/server', () => ({ connection: vi.fn() }));

import WorkspaceBudgetsPage from './page';

it.each([
  ['the report currency', 'USD', 'USD'],
  ['the workspace currency until the database names one', undefined, 'VND'],
])('opens in %s, also without a budget', async (_label, report, shown) => {
  mocks.loadReportCurrency.mockResolvedValue(report);

  const page = await WorkspaceBudgetsPage({
    params: Promise.resolve({ wsId: 'personal' }),
    searchParams: Promise.resolve({}),
  });

  expect(page.type).toBe(mocks.budgetsPage);
  expect(page.props).toMatchObject({ currency: shown, wsId: 'ws-1' });
  expect(mocks.loadReportCurrency).toHaveBeenCalledWith('admin', 'ws-1');
});
