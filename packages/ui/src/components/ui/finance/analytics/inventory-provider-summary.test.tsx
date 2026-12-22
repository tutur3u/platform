import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('InventoryProviderSummary', () => {
  beforeEach(() => {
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
});
