import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RowData } from '@tanstack/react-table';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type {
  InventoryCommerceSummary,
  InventoryCostProfile,
} from '@tuturuuu/internal-api/inventory';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import type { OperationsTableColumn } from './operations-table';
import { currency, money } from './operator-format';
import { ProfitSummaryPanel } from './profit-summary-panel';

const api = vi.hoisted(() => ({
  listInventoryCostProfiles: vi.fn(),
  listInventorySalesByProduct: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/inventory', () => api);

vi.mock('./operations-table', () => ({
  OperationsTable: <Row extends RowData>({
    columns,
    getRowId,
    rows,
  }: {
    columns: OperationsTableColumn<Row>[];
    getRowId: (row: Row) => string;
    rows: Row[];
  }) => (
    <table>
      <tbody>
        {rows.map((row) => (
          <tr aria-label={getRowId(row)} key={getRowId(row)}>
            {columns.map((column) => (
              <td key={column.key}>{column.render(row)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
}));

const text = en.inventory.operator.commerce.pnl;
const states = en.inventory.operator.states;

const summary: InventoryCommerceSummary = {
  currency: 'USD',
  estimatedGrossMarginPercentage: 37,
  estimatedGrossProfit: 111,
  excludedCurrencyCount: 0,
  revenue: 999,
  salesCount: 1,
  unitsSold: 8,
};

/** Profile n belongs to product n and costs 40 USD per unit. */
const profiles = Array.from({ length: 230 }, (_, index) => ({
  currency: 'USD',
  id: `profile-${index + 1}`,
  name: `Profile ${index + 1}`,
  productId: `product-${index + 1}`,
  scenarios: [
    {
      metrics: {
        grossMarginPercentage: 60,
        grossProfitPerUnit: 60,
        totalCostPerUnit: 40,
      },
      name: 'bulk',
    },
  ],
  targetRetailPrice: 100,
})) as unknown as InventoryCostProfile[];

async function listProfiles(
  _wsId: string,
  { page = 1, pageSize = 50 }: { page?: number; pageSize?: number }
) {
  return {
    count: profiles.length,
    data: profiles.slice((page - 1) * pageSize, page * pageSize),
  };
}

function showPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <ProfitSummaryPanel currency="USD" summary={summary} wsId="ws-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const cells = (productId: string) =>
  within(screen.getByRole('row', { name: productId }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

const costed = [
  'Poster',
  '3',
  money(30_000, 'USD'),
  money(12_000, 'USD'),
  money(18_000, 'USD'),
  '60%',
];
const unknownCost = ['Poster', '3', money(30_000, 'USD'), '—', '—', '—'];

function expectTotals() {
  expect(screen.getByText(currency(999, 'USD'))).toBeTruthy();
  expect(screen.getByText(currency(111, 'USD'))).toBeTruthy();
  expect(screen.getByText('37%')).toBeTruthy();
  expect(screen.getByText('8')).toBeTruthy();
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listInventoryCostProfiles.mockImplementation(listProfiles);
  api.listInventorySalesByProduct.mockResolvedValue({
    data: [
      {
        productId: 'product-130',
        productName: 'Poster',
        revenue: 30_000,
        unitsSold: 3,
      },
      {
        productId: 'product-none',
        productName: 'Sticker',
        revenue: 5_000,
        unitsSold: 5,
      },
    ],
  });
});

afterEach(cleanup);

it('works out a product whose only profile is number 130', async () => {
  showPanel();

  await waitFor(() => expect(cells('product-130')).toEqual(costed));
  expect(cells('product-none').at(-1)).toBe(text.uncosted);
  expectTotals();
});

it('does not say No costing while the profiles load', async () => {
  api.listInventoryCostProfiles.mockReturnValue(new Promise(() => {}));
  showPanel();

  await screen.findByRole('row', { name: 'product-130' });
  expect(cells('product-130')).toEqual(unknownCost);
  expect(screen.queryByText(text.uncosted)).toBeNull();
  expect(screen.queryByText(states.errorTitle)).toBeNull();
  expectTotals();
});

it('shows a failed page as an error and loads all profiles on retry', async () => {
  api.listInventoryCostProfiles.mockImplementation(async (wsId, query) => {
    if (query.page === 2) throw new Error('offline');
    return listProfiles(wsId, query);
  });
  showPanel();

  expect(await screen.findByText(states.errorTitle)).toBeTruthy();
  await screen.findByRole('row', { name: 'product-130' });
  expect(cells('product-130')).toEqual(unknownCost);
  expect(screen.queryByText(text.uncosted)).toBeNull();
  expectTotals();

  api.listInventoryCostProfiles.mockImplementation(listProfiles);
  fireEvent.click(screen.getByRole('button', { name: states.retry }));

  await waitFor(() => expect(cells('product-130')).toEqual(costed));
  expect(screen.queryByText(states.errorTitle)).toBeNull();
});
