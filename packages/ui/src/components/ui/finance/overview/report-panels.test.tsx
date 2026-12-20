import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FinanceReport } from '@tuturuuu/internal-api/finance';
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { FinanceReportTranslation } from './report-translation';
import { Capital, Spending, Transfers } from './report-panels';
const { update } = vi.hoisted(() => ({
  update: vi.fn().mockResolvedValue({ message: 'success' }),
}));
vi.mock('@tuturuuu/internal-api/finance', () => ({
  updateTransaction: update,
  getFinanceOverviewMetrics: vi.fn(),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (k: string) => k,
}));
const totals = { total_income: 0, total_expense: 0, net_total: 0 };
const report: FinanceReport = {
  currency: 'VND',
  currencies: ['VND'],
  included: false,
  count: 0,
  prior: totals,
  current: { ...totals, total_expense: 60, data: [] },
  oneOff: {
    visible_count: 1,
    total_income: 5000,
    total_expense: 0,
    net_total: 5000,
    count: 1,
  },
  capital: [
    {
      id: 'sale',
      description: 'House sale',
      category_name: 'House',
      taken_at: '2026-12-16T00:00:00Z',
      local_day: '2026-12-16',
      one_off: true,
      amount: 5000,
      override_flag: null,
    },
  ],
  recent: [],
  transfers: { count: 1, amount: 80 },
  categories: Array.from({ length: 6 }, (_, i) => ({
    category_id: String(i),
    category_name: 'Group ' + i,
    expense: 10,
  })),
};
const details = {
  report,
  hidden: false,
  money: (n: number) => String(n),
  canEdit: true,
  wsId: 'workspace',
};
function renderReport(ui: ReactElement) {
  return render(
    <FinanceReportTranslation.Provider value={(key) => key}>
      {ui}
    </FinanceReportTranslation.Provider>
  );
}
function show(canRead: boolean) {
  const toggle = vi.fn();
  renderReport(
    <QueryClientProvider client={new QueryClient()}>
      <Capital
        details={details}
        actorId="viewer"
        canRead={canRead}
        canManage={false}
        range={{ startDate: '2026-12-01', endDate: '2026-12-20' }}
        confidential={false}
        toggle={toggle}
      />
    </QueryClientProvider>
  );
  return toggle;
}
describe('everyday report panels', () => {
  it('keeps scope local and hides transaction details from stats-only viewers', () => {
    const toggle = show(false);
    expect(screen.queryByText('House sale')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'include' }));
    expect(toggle).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });
  it('discloses one-offs to transaction viewers', async () => {
    show(true);
    await waitFor(() =>
      expect(screen.getByText('House sale')).toBeInTheDocument()
    );
  });
  it('omits classification provenance and the editor on protected rows', () => {
    const privateReport = {
      ...report,
      oneOff: { ...report.oneOff, count: 2 },
      capital: report.capital.map((row) => ({
        ...row,
        override_flag: undefined,
      })),
    };
    renderReport(
      <QueryClientProvider client={new QueryClient()}>
        <Capital
          details={{ ...details, report: privateReport }}
          actorId="viewer"
          canManage={false}
          canRead
          confidential={false}
          range={{ startDate: '2026-12-01', endDate: '2026-12-20' }}
          toggle={vi.fn()}
        />
      </QueryClientProvider>
    );
    expect(screen.getByText('limited')).toBeInTheDocument();
    expect(screen.queryByText(/inherit|override/)).toBeNull();
    expect(screen.queryByRole('button', { name: /House sale/ })).toBeNull();
    expect(
      screen.getByRole('link', { name: /House sale/ })
    ).toBeInTheDocument();
  });
  it('uses Other beyond five categories and keeps transfers separate', () => {
    renderReport(
      <>
        <Spending {...details} />
        <Transfers {...details} />
      </>
    );
    expect(screen.getByText('other')).toBeInTheDocument();
    expect(screen.queryByText('Group 5')).toBeNull();
    fireEvent.click(screen.getByText('show-all'));
    expect(screen.getByText('Group 5')).toBeInTheDocument();
    expect(screen.getByText('80')).toBeInTheDocument();
  });
  it('does not expose category rankings when masked', () => {
    renderReport(<Spending {...details} hidden />);
    expect(screen.queryByText('Group 0')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});
