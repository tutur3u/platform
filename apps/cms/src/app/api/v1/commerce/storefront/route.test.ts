import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getCmsWorkspaceAccess: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@/lib/external-projects/access', () => ({
  getCmsWorkspaceAccess: mocks.getCmsWorkspaceAccess,
  hasCmsCommerceInsightsPermission: () => true,
  hasCmsCommerceStorefrontPublishPermission: () => true,
  hasCmsCommerceStorefrontReadPermission: () => true,
}));

import { GET as getInsights } from '../insights/route';
import { GET, POST } from './route';

type Row = Record<string, unknown>;

const stock = (overrides: Row = {}): Row => ({
  amount: 5,
  created_at: '2026-01-01T00:00:00+00:00',
  price: 10.81,
  product_id: 'product-1',
  unit_id: 'unit-1',
  warehouse_id: 'warehouse-1',
  ...overrides,
});

const shop = (overrides: Row = {}): Row => ({
  created_at: '2026-01-01T00:00:00+00:00',
  currency: 'USD',
  deleted_at: null,
  id: 'storefront-1',
  status: 'published',
  ws_id: 'ws-1',
  ...overrides,
});

const closedShops: [string, Row][] = [
  ['deleted', { deleted_at: '2026-02-01T00:00:00+00:00' }],
  ['archived', { status: 'archived' }],
];

/** A query over in-memory rows that applies filters, order and limit. */
function createQuery(source: Row[], error: { message: string } | null) {
  let rows = [...source];
  const query = {
    eq: (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return query;
    },
    is: (column: string, value: unknown) => {
      rows = rows.filter((row) => (row[column] ?? null) === value);
      return query;
    },
    limit: (count: number) => {
      rows = rows.slice(0, count);
      return query;
    },
    maybeSingle: async () => ({
      data: error ? null : (rows[0] ?? null),
      error,
    }),
    neq: (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] !== value);
      return query;
    },
    order: (column: string) => {
      rows.sort((left, right) =>
        String(left[column]).localeCompare(String(right[column]))
      );
      return query;
    },
    select: () => query,
    then: (resolve: (result: unknown) => unknown) =>
      resolve({ data: error ? null : rows, error }),
  };
  return query;
}

function setupStore({
  currency = 'USD',
  errors = {},
  stockRows,
  storefronts = [shop({ currency })],
  workspaceCurrency = currency,
}: {
  currency?: string;
  errors?: Record<string, { message: string }>;
  stockRows: Row[];
  storefronts?: Row[];
  workspaceCurrency?: string | null;
}) {
  const inserted: Row[] = [];
  const tables: Record<string, Row[]> = {
    inventory_products: stockRows,
    inventory_storefronts: storefronts,
    workspace_configs: workspaceCurrency
      ? [{ id: 'DEFAULT_CURRENCY', value: workspaceCurrency, ws_id: 'ws-1' }]
      : [{ id: 'DEFAULT_CURRENCY', value: 'EUR', ws_id: 'ws-2' }],
    workspace_products: [
      { id: 'product-1', name: 'Poster', ws_id: 'ws-1' },
      { id: 'product-2', name: 'Other shop poster', ws_id: 'ws-2' },
    ],
  };
  const from = (table: string) => ({
    ...createQuery(tables[table] ?? [], errors[table] ?? null),
    insert: async (row: Row) => {
      // inventory_storefront_listings_target_check
      if (!row.product_id || !row.unit_id || !row.warehouse_id) {
        return { error: { message: 'violates check constraint' } };
      }
      inserted.push(row);
      return { error: null };
    },
  });
  mocks.createAdminClient.mockResolvedValue({ from, schema: () => ({ from }) });
  return inserted;
}

function publish(productId = 'product-1') {
  return POST(
    new Request('http://localhost/api/v1/commerce/storefront', {
      body: JSON.stringify({ productId, wsId: 'ws-1' }),
      method: 'POST',
    })
  );
}

describe('publishing a product to the storefront', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCmsWorkspaceAccess.mockResolvedValue({
      canAccessWorkspace: true,
      normalizedWorkspaceId: 'ws-1',
      workspacePermissions: {},
    });
  });

  it.each([
    ['VND', 185_000, 185_000],
    ['USD', 10.81, 1081],
  ])('saves a %s price in minor units', async (currency, price, expected) => {
    const inserted = setupStore({ currency, stockRows: [stock({ price })] });

    expect((await publish()).status).toBe(201);
    expect(inserted).toEqual([
      expect.objectContaining({
        price: expected,
        product_id: 'product-1',
        status: 'published',
      }),
    ]);
  });

  it.each([
    ['no stock row', []],
    ['an empty price', [stock({ price: null })]],
    ['a zero price', [stock({ price: 0 })]],
  ])('refuses a product with %s', async (_label, stockRows) => {
    const inserted = setupStore({ stockRows });

    const response = await publish();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'price_missing' });
    expect(inserted).toEqual([]);
  });

  it('refuses when the price cannot be read', async () => {
    const inserted = setupStore({
      errors: { inventory_products: { message: 'read failed' } },
      stockRows: [stock()],
    });

    const response = await publish();

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'price_unavailable' });
    expect(inserted).toEqual([]);
  });

  it.each(closedShops)('skips an older %s shop', async (_label, closed) => {
    const inserted = setupStore({
      stockRows: [stock()],
      storefronts: [
        shop({
          created_at: '2026-03-01T00:00:00+00:00',
          id: 'storefront-2',
        }),
        shop(closed),
      ],
    });

    expect((await publish()).status).toBe(201);
    expect(inserted).toEqual([
      expect.objectContaining({ storefront_id: 'storefront-2' }),
    ]);

    const url = 'http://localhost/api/v1/commerce?wsId=ws-1';
    const overview = await GET(new Request(url));
    expect(await overview.json()).toMatchObject({
      storefront: { id: 'storefront-2' },
    });
  });

  it.each(closedShops)('finds no shop if it is %s', async (_label, closed) => {
    const inserted = setupStore({
      stockRows: [stock()],
      storefronts: [shop(closed), shop({ id: 'other', ws_id: 'ws-2' })],
    });

    const response = await publish();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'no_storefront' });
    expect(inserted).toEqual([]);

    const url = 'http://localhost/api/v1/commerce?wsId=ws-1';
    const overview = await GET(new Request(url));
    expect(await overview.json()).toEqual({ listings: [], storefront: null });
    const insights = await getInsights(new Request(url));
    expect(await insights.json()).toMatchObject({ hasStorefront: false });
  });

  it('does not report a failed shop read as no shop', async () => {
    const inserted = setupStore({
      errors: { inventory_storefronts: { message: 'read failed' } },
      stockRows: [stock()],
    });

    const response = await publish();

    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty('code');
    expect(inserted).toEqual([]);
  });

  it.each([
    ['VND', 'USD', 185_000],
    ['USD', 'VND', 10.81],
    [null, 'VND', 10.81],
  ])('refuses a price in %s for a shop in %s', async (from, to, price) => {
    const inserted = setupStore({
      currency: to,
      stockRows: [stock({ price })],
      workspaceCurrency: from,
    });

    const response = await publish();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'currency_mismatch' });
    expect(inserted).toEqual([]);
  });

  it.each([
    'ALL',
    'COP',
    'HUF',
    'IDR',
    'LAK',
    'MGA',
    'PKR',
    'SOS',
    'YER',
    ' idr ',
  ])('does not publish in %s yet', async (currency) => {
    const inserted = setupStore({ currency, stockRows: [stock()] });

    const response = await publish();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'currency_unsupported',
    });
    expect(inserted).toEqual([]);
  });

  it.each([
    ['has no currency setting', null],
    ['writes the currency in lower case', ' usd '],
  ])('publishes to a USD shop when the workspace %s', async (_label, value) => {
    const inserted = setupStore({
      stockRows: [stock()],
      workspaceCurrency: value,
    });

    expect((await publish()).status).toBe(201);
    expect(inserted).toEqual([expect.objectContaining({ price: 1081 })]);
  });

  it('refuses when the workspace currency cannot be read', async () => {
    const inserted = setupStore({
      errors: { workspace_configs: { message: 'read failed' } },
      stockRows: [stock()],
    });

    const response = await publish();

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'price_unavailable' });
    expect(inserted).toEqual([]);
  });

  it('refuses stock rows with different prices', async () => {
    const inserted = setupStore({
      stockRows: [
        stock({ price: 15 }),
        stock({ price: 10, unit_id: 'unit-2' }),
      ],
    });

    const response = await publish();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'price_conflict' });
    expect(inserted).toEqual([]);
  });

  it('sells the stock row in stock when the prices match', async () => {
    const inserted = setupStore({
      stockRows: [
        stock({ amount: 0, unit_id: 'unit-0', warehouse_id: 'warehouse-0' }),
        stock({ unit_id: 'unit-2', warehouse_id: 'warehouse-2' }),
      ],
    });

    expect((await publish()).status).toBe(201);
    expect(inserted).toEqual([
      expect.objectContaining({
        price: 1081,
        unit_id: 'unit-2',
        warehouse_id: 'warehouse-2',
      }),
    ]);
  });

  it('refuses a product from another workspace', async () => {
    const inserted = setupStore({
      stockRows: [stock({ product_id: 'product-2' })],
    });

    expect((await publish('product-2')).status).toBe(404);
    expect(inserted).toEqual([]);
  });
});
