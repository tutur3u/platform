// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FinanceReportSettings } from './report-settings';

const mocks = vi.hoisted(() => ({
  metrics: vi.fn(),
  save: vi.fn(),
  configs: {} as Record<string, string | null>,
}));

vi.mock('@tuturuuu/internal-api/finance', () => ({
  getFinanceOverviewMetrics: mocks.metrics,
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getUserConfig: async (id: string) => ({ value: mocks.configs[id] ?? null }),
  updateUserConfig: mocks.save,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-currency', () => ({
  useWorkspaceCurrency: () => ({
    currency: 'VND',
    error: null,
    isLoading: false,
  }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
// Radix Select needs pointer capture, which jsdom lacks.
vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    children,
    onValueChange,
    value,
  }: {
    children: React.ReactNode;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      aria-label="report_currency"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: React.ReactNode }) => children,
  SelectItem: ({ value }: { value: string }) => (
    <option value={value}>{value}</option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FinanceReportSettings workspaceId="ws-1" userId="user-1" />
    </QueryClientProvider>
  );

beforeEach(() => {
  mocks.configs = {};
  mocks.metrics
    .mockReset()
    .mockResolvedValue({ report: { currencies: ['USD', 'VND'] } });
  mocks.save.mockReset().mockImplementation(async (id, value) => {
    mocks.configs[id] = value || null;
    return { message: 'success' };
  });
});
afterEach(cleanup);

it('saves the one-off choice for this person and workspace', async () => {
  show();
  const toggle = await screen.findByRole('switch', { name: 'include_one_off' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      'FINANCE_INCLUDE_ONE_OFF_ws-1',
      'true'
    )
  );
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
});

it('saves a report currency and clears it for the workspace default', async () => {
  show();
  const picker = (await screen.findByRole('combobox', {
    name: 'report_currency',
  })) as HTMLSelectElement;
  expect(picker.value).toBe('VND');
  fireEvent.change(picker, { target: { value: 'USD' } });
  await waitFor(() => expect(picker.value).toBe('USD'));
  expect(mocks.save).toHaveBeenLastCalledWith(
    'FINANCE_REPORT_CURRENCY_ws-1',
    'USD'
  );
  fireEvent.change(picker, { target: { value: 'VND' } });
  await waitFor(() =>
    expect(mocks.save).toHaveBeenLastCalledWith(
      'FINANCE_REPORT_CURRENCY_ws-1',
      ''
    )
  );
});

it('hides the currency picker when wallets share one currency', async () => {
  mocks.metrics.mockResolvedValue({ report: { currencies: ['VND'] } });
  show();
  expect(
    await screen.findByRole('switch', { name: 'include_one_off' })
  ).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
});

it.each([
  ['the viewer has no report', () => Promise.resolve({ report: null })],
  ['the report is refused', () => Promise.reject(new Error('Forbidden'))],
])('shows nothing when %s', async (_name, answer) => {
  mocks.metrics.mockImplementation(answer);
  const { container } = show();
  await waitFor(() => expect(mocks.metrics).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(container.innerHTML).toBe('');
});
