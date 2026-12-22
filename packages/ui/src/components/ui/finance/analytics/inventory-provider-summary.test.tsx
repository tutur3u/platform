import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DATE_PRESET_OPTIONS,
  type DateRange,
  getPresetRange,
} from '../../../../hooks/use-analytics-filters';
import { InventoryProviderSummary } from './inventory-provider-summary';

const mocks = vi.hoisted(() => ({ entries: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => ({
  listInventoryFinanceEntries: mocks.entries,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function renderWithNumbersHidden(hidden: boolean) {
  document.cookie = `finance-confidential-mode=${hidden};path=/`;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InventoryProviderSummary canManageFinance currency="USD" wsId="ws-1" />
    </QueryClientProvider>
  );
}

function renderWithRange(range: DateRange) {
  document.cookie = 'finance-confidential-mode=false;path=/';
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <InventoryProviderSummary
        canManageFinance
        currency="USD"
        endDate={range.endDate}
        startDate={range.startDate}
        wsId="ws-1"
      />
    </QueryClientProvider>
  );
}

async function expectRequestedRange(startDate?: string, endDate?: string) {
  expect((await screen.findAllByText('$75.00')).length).toBeGreaterThan(0);
  expect(mocks.entries).toHaveBeenCalledExactlyOnceWith('ws-1', {
    currency: 'USD',
    endDate,
    limit: 1,
    startDate,
  });
}

describe('InventoryProviderSummary', () => {
  beforeEach(() => {
    mocks.entries.mockReset();
    mocks.entries.mockResolvedValue({
      summary: {
        netSales: [{ amount: 75, currency: 'USD' }],
        providers: [
          { netSales: [{ amount: 75, currency: 'USD' }], provider: 'polar' },
        ],
      },
    });
  });

  it('shows sales totals when numbers are visible', async () => {
    renderWithNumbersHidden(false);
    expect((await screen.findAllByText('$75.00')).length).toBeGreaterThan(0);
    expect(screen.queryByText('•••••')).toBeNull();
  });

  it('masks every sales total when numbers are hidden', async () => {
    renderWithNumbersHidden(true);
    expect((await screen.findAllByText('•••••')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it.each(DATE_PRESET_OPTIONS.map(({ value }) => value))(
    'loads sales totals for the exact range of the %s preset',
    async (preset) => {
      const range = getPresetRange(preset);
      renderWithRange(range);
      await expectRequestedRange(
        range.startDate ?? undefined,
        range.endDate ?? undefined
      );
    }
  );

  it('covers whole UTC days for date-only values', async () => {
    renderWithRange({ startDate: '2026-12-01', endDate: '2026-12-22' });
    await expectRequestedRange(
      '2026-12-01T00:00:00.000Z',
      '2026-12-22T23:59:59.999Z'
    );
  });

  it('keeps the moment of timestamps with an offset', async () => {
    renderWithRange({
      startDate: '2026-12-01T00:00:00+07:00',
      endDate: '2026-12-22T23:59:59.999+07:00',
    });
    await expectRequestedRange(
      '2026-11-30T17:00:00.000Z',
      '2026-12-22T16:59:59.999Z'
    );
  });

  it('accepts a range that mixes a date and a timestamp', async () => {
    renderWithRange({
      startDate: '2026-12-01',
      endDate: '2026-12-22T16:59:59.999Z',
    });
    await expectRequestedRange(
      '2026-12-01T00:00:00.000Z',
      '2026-12-22T16:59:59.999Z'
    );
  });
});
