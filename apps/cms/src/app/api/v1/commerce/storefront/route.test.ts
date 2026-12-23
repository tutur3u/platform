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
  hasCmsCommerceStorefrontPublishPermission: () => true,
  hasCmsCommerceStorefrontReadPermission: () => true,
}));

import { POST } from './route';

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

/** A query over in-memory rows that applies filters, order and limit. */
function createQuery(source: Row[], error: { message: string } | null) {
  let rows = [...source];
  const query = {
    eq: (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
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
    order: (column: string) => {
      rows.sort((left, right) => Number(left[column]) - Number(right[column]));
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
  stockError = null,
  stockRows,
}: {
  currency?: string;
  stockError?: { message: string } | null;
  stockRows: Row[];
}) {
  const inserted: Row[] = [];
  const tables: Record<string, Row[]> = {
    inventory_products: stockRows,
    inventory_storefronts: [{ currency, id: 'storefront-1', ws_id: 'ws-1' }],
    workspace_products: [
      { id: 'product-1', name: 'Poster', ws_id: 'ws-1' },
      { id: 'product-2', name: 'Other shop poster', ws_id: 'ws-2' },
    ],
  };
  const from = (table: string) => ({
    ...createQuery(
      tables[table] ?? [],
      table === 'inventory_products' ? stockError : null
    ),
    insert: async (row: Row) => {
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
      stockError: { message: 'read failed' },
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

  it('refuses a product from another workspace', async () => {
    const inserted = setupStore({
      stockRows: [stock({ product_id: 'product-2' })],
    });

    expect((await publish('product-2')).status).toBe(404);
    expect(inserted).toEqual([]);
  });
});
