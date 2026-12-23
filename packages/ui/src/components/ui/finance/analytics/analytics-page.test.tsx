import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceNumbersVisibilityToggle } from '../shared/numbers-visibility-toggle';
import AnalyticsPage from './analytics-page';

const mocks = vi.hoisted(() => ({
  balance: vi.fn(),
  categories: vi.fn(),
  summary: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/finance', () => ({
  listFinanceBalanceTrend: mocks.balance,
  listFinanceCategoryBreakdown: mocks.categories,
  listFinanceIncomeExpenseSummary: mocks.summary,
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

const EYE_ICONS = '.lucide-eye, .lucide-eye-off';

function setPreference(name: string, value: boolean) {
  document.cookie = `finance-${name}=${value};path=/`;
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AnalyticsPage wsId="ws-1" currency="USD" />
    </QueryClientProvider>
  );
}

function expectLastRequests(includeConfidential: boolean) {
  for (const request of [mocks.summary, mocks.balance, mocks.categories])
    expect(request).toHaveBeenLastCalledWith(
      'ws-1',
      expect.objectContaining({ includeConfidential })
    );
}

describe('AnalyticsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setPreference('confidential-mode', false);
    setPreference('include-confidential', true);
    mocks.balance.mockResolvedValue([{ date: '2026-12-01', balance: 4321 }]);
    mocks.categories.mockResolvedValue([]);
    mocks.summary.mockResolvedValue({
      average_expense: 0,
      average_income: 0,
      data: [],
      net_total: 1234,
      total_expense: 0,
      total_income: 1234,
    });
  });

  it('has no numbers visibility button of its own', async () => {
    const toggle = render(<FinanceNumbersVisibilityToggle />);
    expect(toggle.container.querySelector(EYE_ICONS)).not.toBeNull();
    toggle.unmount();

    const { container } = renderPage();
    expect(await screen.findByText('$4,321')).toBeInTheDocument();
    expect(container.querySelector(EYE_ICONS)).toBeNull();
  });

  it('requests data with the include confidential setting and follows changes', async () => {
    renderPage();
    await waitFor(() => expectLastRequests(true));

    act(() => {
      setPreference('include-confidential', false);
      window.dispatchEvent(new Event('finance-include-confidential-change'));
    });
    await waitFor(() => expectLastRequests(false));
  });

  it('asks for calendar dates and names the viewer time zone', async () => {
    renderPage();
    await waitFor(() => expectLastRequests(true));

    const date = expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/);
    for (const request of [mocks.summary, mocks.balance])
      expect(request).toHaveBeenLastCalledWith(
        'ws-1',
        expect.objectContaining({ endDate: date, startDate: date })
      );
    expect(mocks.summary).toHaveBeenLastCalledWith(
      'ws-1',
      expect.objectContaining({ timezone: expect.any(String) })
    );
  });

  it('excludes confidential rows without masking the remaining amounts', async () => {
    setPreference('include-confidential', false);
    renderPage();
    await waitFor(() => expectLastRequests(false));

    expect(await screen.findByText('$4,321')).toBeInTheDocument();
    expect(await screen.findAllByText('$1,234')).toHaveLength(2);
    expect(screen.queryByText('•••••')).toBeNull();
  });

  it('masks amounts when numbers are hidden', async () => {
    setPreference('confidential-mode', true);
    renderPage();

    expect((await screen.findAllByText('•••••')).length).toBeGreaterThan(1);
    await waitFor(() => expect(mocks.balance).toHaveBeenCalled());
    expect(screen.queryByText('$1,234')).toBeNull();
    expect(screen.queryByText('$4,321')).toBeNull();
  });

  it('names the currency of the totals and marks converted ones', async () => {
    mocks.summary.mockResolvedValue({
      average_expense: 0,
      average_income: 0,
      currency: 'GBP',
      data: [],
      is_estimated: true,
      net_total: 1234,
      total_expense: 0,
      total_income: 1234,
    });
    renderPage();

    expect(await screen.findAllByText('≈ £1,234')).toHaveLength(2);
    expect(screen.getByText('GBP')).toBeInTheDocument();
    expect(screen.getByText('£4,321')).toBeInTheDocument();
  });
});
