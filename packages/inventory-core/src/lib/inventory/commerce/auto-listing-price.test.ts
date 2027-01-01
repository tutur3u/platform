import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createStorefront: vi.fn(),
  createStorefrontListing: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('./repository', () => ({
  createStorefront: mocks.createStorefront,
  createStorefrontListing: mocks.createStorefrontListing,
}));

import {
  autoCreateProductListing,
  backfillProductListings,
} from './auto-listing';

type Row = Record<string, unknown>;

const stock = (overrides: Row = {}): Row => ({
  amount: 5,
  created_at: '2026-01-01T00:00:00+00:00',
  price: 10.81,
  unit_id: 'unit-1',
  warehouse_id: 'warehouse-1',
  ...overrides,
});

function setupStore({
  configError = null,
  currency = 'USD',
  stockRows = [],
  workspaceCurrency = currency,
}: {
  configError?: { message: string } | null;
  currency?: string;
  stockRows?: Row[];
  workspaceCurrency?: string;
}) {
  const tables: Record<string, Row[]> = {
    inventory_products: stockRows,
    inventory_storefront_listings: [],
    inventory_storefronts: [{ currency, id: 'storefront-1' }],
    workspace_configs: [{ value: workspaceCurrency }],
    workspace_products: [{ id: 'product-1', name: 'Poster' }],
  };
  const from = (table: string) => {
    const rows = tables[table] ?? [];
    const result = { count: rows.length, data: rows, error: null };
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({
        data: rows[0] ?? null,
        error: table === 'workspace_configs' ? configError : null,
      }),
      then: (resolve: (value: unknown) => unknown) => resolve(result),
    };
    for (const method of [
      'eq',
      'is',
      'limit',
      'neq',
      'not',
      'order',
      'select',
    ]) {
      query[method] = () => query;
    }
    return query;
  };
  mocks.createAdminClient.mockResolvedValue({ from, schema: () => ({ from }) });
}

const createFor = (priceMajor: number) =>
  autoCreateProductListing('ws-1', {
    priceMajor,
    productId: 'product-1',
    title: 'Poster',
    unitId: 'unit-1',
    warehouseId: 'warehouse-1',
  });

describe('automatic listing prices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createStorefrontListing.mockResolvedValue({});
  });

  it.each([
    ['VND', 185_000, 185_000],
    ['USD', 10.81, 1081],
  ])(
    'drafts a %s listing in minor units',
    async (currency, price, expected) => {
      setupStore({ currency, stockRows: [stock({ price })] });

      await createFor(price);
      expect(await backfillProductListings('ws-1')).toEqual({
        created: 1,
        otherCurrency: false,
      });

      expect(mocks.createStorefrontListing).toHaveBeenCalledTimes(2);
      for (const [, , payload] of mocks.createStorefrontListing.mock.calls) {
        expect(payload).toMatchObject({ price: expected, status: 'draft' });
      }
    }
  );

  it('drafts nothing for a product without a price above zero', async () => {
    setupStore({ stockRows: [stock({ price: 0 })] });

    await createFor(0);
    await createFor(Number.NaN);

    expect(await backfillProductListings('ws-1')).toEqual({
      created: 0,
      otherCurrency: false,
    });
    expect(mocks.createStorefrontListing).not.toHaveBeenCalled();
  });

  it('drafts nothing when the storefront sells in another currency', async () => {
    setupStore({
      currency: 'USD',
      stockRows: [stock({ price: 185_000 })],
      workspaceCurrency: 'VND',
    });

    await createFor(185_000);

    expect(await backfillProductListings('ws-1')).toEqual({
      created: 0,
      otherCurrency: true,
    });
    expect(mocks.createStorefrontListing).not.toHaveBeenCalled();
  });

  it('drafts nothing while the workspace currency cannot be read', async () => {
    const configError = { message: 'read failed' };
    setupStore({ configError, stockRows: [stock({})] });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    await createFor(10.81);

    await expect(backfillProductListings('ws-1')).rejects.toBe(configError);
    expect(mocks.createStorefrontListing).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('drafts the sellable stock row at its own price', async () => {
    setupStore({
      stockRows: [
        stock({ amount: 0, price: 9, unit_id: 'unit-0' }),
        stock({ price: 12.5, unit_id: 'unit-2', warehouse_id: 'warehouse-2' }),
      ],
    });

    expect(await backfillProductListings('ws-1')).toMatchObject({
      created: 1,
    });
    expect(mocks.createStorefrontListing).toHaveBeenCalledWith(
      'ws-1',
      'storefront-1',
      expect.objectContaining({
        price: 1250,
        unitId: 'unit-2',
        warehouseId: 'warehouse-2',
      })
    );
  });
});
