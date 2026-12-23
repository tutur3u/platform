import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const WS_ID = '42529372-c669-4833-bb32-2cab1f4ffd83';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const WAREHOUSE_ID = '22222222-2222-4222-8222-222222222222';
const UNIT_ID = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getInventoryCatalogProducts: vi.fn(),
  getUserGroupRoutePermissions: vi.fn(),
  inventoryProductsRange: vi.fn(),
  resolveUserGroupRouteWorkspaceId: vi.fn(),
  unitsEq: vi.fn(),
  warehousesOrder: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
}));
vi.mock('@tuturuuu/inventory-core/product-rpc', () => ({
  getInventoryCatalogProducts: (...args: unknown[]) =>
    mocks.getInventoryCatalogProducts(...args),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: (...args: unknown[]) =>
    mocks.getUserGroupRoutePermissions(...args),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  resolveUserGroupRouteWorkspaceId: (...args: unknown[]) =>
    mocks.resolveUserGroupRouteWorkspaceId(...args),
}));

function makePermissions(...granted: string[]) {
  const set = new Set(granted);
  return {
    containsPermission: (perm: string) => set.has(perm),
    withoutPermission: (perm: string) => !set.has(perm),
  };
}

function sampleCatalogProduct() {
  return {
    category_id: '44444444-4444-4444-8444-444444444444',
    description: '8 sessions package',
    finance_category_id: '77777777-7777-4777-8777-777777777777',
    id: PRODUCT_ID,
    inventory_manufacturers: {
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Easy Center',
    },
    inventory_owners: {
      id: '66666666-6666-4666-8666-666666666666',
      name: 'Internal Owner',
    },
    inventory_products: [
      {
        amount: 99,
        created_at: '2026-12-01T00:00:00Z',
        inventory_units: { id: UNIT_ID, name: 'Cái' },
        inventory_warehouses: {
          id: WAREHOUSE_ID,
          name: 'Easy Center - 24 Trường Sa',
        },
        min_amount: 0,
        price: 78750,
        revenue_share_bps: 500,
        revenue_share_partner: {
          id: '88888888-8888-4888-8888-888888888888',
          name: 'Partner Org',
        },
        revenue_share_partner_id: '88888888-8888-4888-8888-888888888888',
        unit_id: UNIT_ID,
        warehouse_id: WAREHOUSE_ID,
      },
    ],
    name: '630.000đ - 8 days',
    owner_id: '66666666-6666-4666-8666-666666666666',
    product_stock_changes: [
      {
        amount: -2,
        beneficiary: {
          email: 'beneficiary@example.com',
          full_name: 'Beneficiary Person',
        },
        creator: {
          email: 'creator@example.com',
          full_name: 'Creator Person',
        },
      },
    ],
    transaction_categories: {
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Tuition',
    },
    usage: 'Internal usage note',
  };
}

function makeRequest() {
  return new Request(
    `https://tuturuuu.com/contacts/api/v1/workspaces/${WS_ID}/products/options`
  );
}

describe('users-core products/options route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveUserGroupRouteWorkspaceId.mockResolvedValue(WS_ID);
    mocks.getInventoryCatalogProducts.mockResolvedValue({
      data: [sampleCatalogProduct()],
    });
    mocks.warehousesOrder.mockResolvedValue({
      data: [{ id: WAREHOUSE_ID, name: 'Easy Center - 24 Trường Sa' }],
      error: null,
    });
    mocks.unitsEq.mockResolvedValue({
      data: [{ id: UNIT_ID, name: 'Cái' }],
      error: null,
    });
    mocks.inventoryProductsRange.mockResolvedValue({
      data: [
        {
          product_id: PRODUCT_ID,
          unit_id: UNIT_ID,
          warehouse_id: WAREHOUSE_ID,
        },
      ],
      error: null,
    });
    mocks.createAdminClient.mockResolvedValue({
      schema: () => ({
        from: (table: string) => {
          if (table === 'inventory_warehouses') {
            return {
              select: () => ({
                eq: () => ({
                  order: mocks.warehousesOrder,
                }),
              }),
            };
          }
          if (table === 'inventory_units') {
            return {
              select: () => ({
                eq: mocks.unitsEq,
              }),
            };
          }
          if (table === 'inventory_products') {
            return {
              select: () => ({
                in: () => ({
                  order: () => ({
                    order: () => ({
                      order: () => ({
                        range: mocks.inventoryProductsRange,
                      }),
                    }),
                  }),
                }),
              }),
            };
          }
          throw new Error(`Unexpected private table query: ${table}`);
        },
      }),
    });
  });

  it('returns only minimal link allowlist without stock/PII/owner/finance fields for update_user_groups-only callers', async () => {
    mocks.getUserGroupRoutePermissions.mockResolvedValue(
      makePermissions('update_user_groups')
    );

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ wsId: WS_ID }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.getInventoryCatalogProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        includeStock: false,
        wsId: WS_ID,
      })
    );
    expect(body.warehouses).toEqual([
      { id: WAREHOUSE_ID, name: 'Easy Center - 24 Trường Sa' },
    ]);
    expect(body.data).toEqual([
      {
        category_id: '44444444-4444-4444-8444-444444444444',
        description: '8 sessions package',
        id: PRODUCT_ID,
        inventory_products: [
          {
            inventory_units: { id: UNIT_ID, name: 'Cái' },
            inventory_warehouses: {
              id: WAREHOUSE_ID,
              name: 'Easy Center - 24 Trường Sa',
            },
            unit_id: UNIT_ID,
            warehouse_id: WAREHOUSE_ID,
          },
        ],
        manufacturer: 'Easy Center',
        name: '630.000đ - 8 days',
      },
    ]);

    const [product] = body.data;
    expect(Object.keys(product).sort()).toEqual([
      'category_id',
      'description',
      'id',
      'inventory_products',
      'manufacturer',
      'name',
    ]);
    expect(product).not.toHaveProperty('product_stock_changes');
    expect(product).not.toHaveProperty('inventory_owners');
    expect(product).not.toHaveProperty('owner_id');
    expect(product).not.toHaveProperty('transaction_categories');
    expect(product).not.toHaveProperty('finance_category_id');
    expect(product).not.toHaveProperty('usage');
    expect(product.inventory_products[0]).not.toHaveProperty('amount');
    expect(product.inventory_products[0]).not.toHaveProperty('min_amount');
    expect(product.inventory_products[0]).not.toHaveProperty('price');
    expect(product.inventory_products[0]).not.toHaveProperty(
      'revenue_share_partner_id'
    );
    expect(product.inventory_products[0]).not.toHaveProperty(
      'revenue_share_bps'
    );
    expect(product.inventory_products[0]).not.toHaveProperty(
      'revenue_share_partner'
    );
  });

  it('strips product_stock_changes and stock/price/revenue-share fields for view_inventory_catalog-only callers', async () => {
    mocks.getUserGroupRoutePermissions.mockResolvedValue(
      makePermissions('view_inventory_catalog')
    );

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ wsId: WS_ID }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.getInventoryCatalogProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        includeStock: false,
        wsId: WS_ID,
      })
    );
    const [product] = body.data;
    expect(product).not.toHaveProperty('product_stock_changes');
    expect(product.inventory_products).toEqual([
      {
        inventory_units: { id: UNIT_ID, name: 'Cái' },
        inventory_warehouses: {
          id: WAREHOUSE_ID,
          name: 'Easy Center - 24 Trường Sa',
        },
        unit_id: UNIT_ID,
        warehouse_id: WAREHOUSE_ID,
      },
    ]);
    expect(product.inventory_products[0]).not.toHaveProperty('amount');
    expect(product.inventory_products[0]).not.toHaveProperty('min_amount');
    expect(product.inventory_products[0]).not.toHaveProperty('price');
    expect(product.inventory_products[0]).not.toHaveProperty(
      'revenue_share_partner_id'
    );
    expect(product.inventory_products[0]).not.toHaveProperty(
      'revenue_share_bps'
    );
    expect(product.inventory_products[0]).not.toHaveProperty(
      'revenue_share_partner'
    );
  });

  it('keeps stock quantities and prices, without stock changes, for callers with catalog and stock permissions', async () => {
    mocks.getUserGroupRoutePermissions.mockResolvedValue(
      makePermissions('view_inventory_catalog', 'view_stock_quantity')
    );

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ wsId: WS_ID }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.getInventoryCatalogProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        includeStock: true,
        wsId: WS_ID,
      })
    );
    expect(mocks.inventoryProductsRange).not.toHaveBeenCalled();
    expect(body.data[0].inventory_products).toEqual([
      expect.objectContaining({
        amount: 99,
        min_amount: 0,
        price: 78750,
        revenue_share_bps: 500,
        unit_id: UNIT_ID,
        warehouse_id: WAREHOUSE_ID,
      }),
    ]);
    expect(body.data[0]).not.toHaveProperty('product_stock_changes');
    expect(JSON.stringify(body)).not.toContain('@');
  });

  it('denies callers with neither inventory catalog nor update_user_groups permission', async () => {
    mocks.getUserGroupRoutePermissions.mockResolvedValue(
      makePermissions('view_user_groups')
    );

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ wsId: WS_ID }),
    });

    expect(response.status).toBe(403);
    expect(mocks.getInventoryCatalogProducts).not.toHaveBeenCalled();
  });
});
