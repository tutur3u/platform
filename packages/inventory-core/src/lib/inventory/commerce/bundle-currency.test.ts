import type {
  InventoryBundle,
  InventoryPublicStorefrontResponse,
} from '@tuturuuu/internal-api/inventory';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleCurrencyError } from './bundle-currency';
import { createBundle, updateBundle } from './bundles';
import {
  getCachedPublicStorefront,
  getPublicStorefront,
} from './public-storefront';
import {
  createStorefrontListing,
  updateStorefrontListing,
} from './repository-listings';

vi.mock('server-only', () => ({}));

type Result = { data: unknown; error: unknown };

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  rpc: vi.fn(),
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  writes: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => mocks.createAdminClient(),
}));

vi.mock('./polar-product-sync', () => ({
  scheduleBundlePolarSync: vi.fn(),
  scheduleInventoryPolarProductArchive: vi.fn(),
  scheduleListingPolarSync: vi.fn(),
  scheduleVariantPolarSync: vi.fn(),
}));

/** A query that ends in the table's row set, or its first row. */
function from(table: string) {
  const result = (): Result => mocks.tables[table] ?? { data: [], error: null };
  const single = async () => {
    const { data, error } = result();
    return { data: Array.isArray(data) ? (data[0] ?? null) : data, error };
  };
  const query: Record<string, unknown> = {
    maybeSingle: single,
    single,
    // oxlint-disable-next-line unicorn/no-thenable -- queries are awaited
    then: (resolve: (value: Result) => unknown) =>
      Promise.resolve(result()).then(resolve),
  };
  for (const method of ['eq', 'in', 'is', 'limit', 'neq', 'select']) {
    query[method] = () => query;
  }
  for (const method of ['insert', 'update']) {
    query[method] = (row: unknown) => {
      mocks.writes(table, row);
      return query;
    };
  }
  return query;
}

function setCurrencies(workspace: string | null, storefront: string) {
  mocks.tables.workspace_configs = {
    data: workspace ? [{ value: workspace }] : [],
    error: null,
  };
  mocks.tables.inventory_storefronts = {
    data: [{ currency: storefront, id: 'shop-1', slug: 'shop' }],
    error: null,
  };
}

const component = {
  productId: 'product-1',
  quantity: 1,
  unitId: 'unit-1',
  warehouseId: 'warehouse-1',
};
const choice = { categoryId: 'category-1', quantityRequired: 1 };

function publicPayload(
  bundle: Partial<InventoryBundle>,
  currency: string
): InventoryPublicStorefrontResponse {
  return {
    bundles: [
      {
        categoryCandidateScope: 'published_listings',
        categoryComponents: [],
        components: [],
        id: 'bundle-1',
        pricingMode: 'fixed_price',
        ...bundle,
      },
    ],
    listings: [
      { bundleId: 'bundle-1', id: 'listing-1', listingType: 'bundle' },
      { bundleId: null, id: 'listing-2', listingType: 'product' },
    ],
    storefront: { currency, id: 'shop-1', wsId: 'ws-1' },
  } as unknown as InventoryPublicStorefrontResponse;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const table of Object.keys(mocks.tables)) delete mocks.tables[table];
  mocks.createAdminClient.mockResolvedValue({
    from,
    schema: () => ({ from, rpc: mocks.rpc }),
  });
});

describe.each([
  ['fresh', getPublicStorefront],
  ['cached', getCachedPublicStorefront],
])('%s public storefront', (_name, read) => {
  it.each([
    [
      'fixed components',
      { components: [component], pricingMode: 'selected_items' },
    ],
    [
      'choices from all stock',
      {
        categoryCandidateScope: 'all_stock',
        categoryComponents: [choice],
        pricingMode: 'selected_items',
      },
    ],
  ])(
    'leaves out a bundle priced from stock by %s in another currency',
    async (_case, bundle) => {
      setCurrencies('VND', 'USD');
      mocks.rpc.mockResolvedValue({
        data: publicPayload(bundle as Partial<InventoryBundle>, 'USD'),
        error: null,
      });

      const payload = await read('shop');

      expect(payload?.bundles).toEqual([]);
      expect(payload?.listings.map(({ id }) => id)).toEqual(['listing-2']);
    }
  );

  it.each([
    ['fixed price', { components: [component] }],
    [
      'price from the listings',
      { categoryComponents: [choice], pricingMode: 'selected_items' },
    ],
  ])('keeps a bundle with a %s in another currency', async (_case, bundle) => {
    setCurrencies('VND', 'USD');
    const data = publicPayload(bundle as Partial<InventoryBundle>, 'USD');
    mocks.rpc.mockResolvedValue({ data, error: null });

    await expect(read('shop')).resolves.toBe(data);
  });

  it.each([
    ['usd', 'USD'],
    [null, 'USD'],
  ])(
    'keeps it when the workspace uses %s and the shop %s',
    async (workspace, shop) => {
      setCurrencies(workspace, shop);
      const data = publicPayload(
        { components: [component as never], pricingMode: 'selected_items' },
        shop
      );
      mocks.rpc.mockResolvedValue({ data, error: null });

      await expect(read('shop')).resolves.toBe(data);
    }
  );

  it('fails when the workspace currency cannot be read', async () => {
    setCurrencies('USD', 'USD');
    const error = { message: 'read failed' };
    mocks.tables.workspace_configs = { data: null, error };
    mocks.rpc.mockResolvedValue({
      data: publicPayload(
        { components: [component as never], pricingMode: 'selected_items' },
        'USD'
      ),
      error: null,
    });

    await expect(read('shop')).rejects.toBe(error);
  });
});

describe('saving a bundle', () => {
  const bundle = {
    components: [component],
    name: 'Kit',
    price: 0,
    pricingMode: 'selected_items' as const,
    slug: 'kit',
    storefrontId: 'shop-1',
  };
  const stored = {
    category_candidate_scope: 'published_listings',
    description: null,
    image_url: null,
    max_per_order: 99,
    name: 'Kit',
    price: 0,
    pricing_mode: 'selected_items',
    slug: 'kit',
    status: 'draft',
    storefront_id: null,
  };

  beforeEach(() => {
    mocks.rpc.mockResolvedValue({
      data: { id: 'bundle-1', name: 'Kit' },
      error: null,
    });
    mocks.tables.inventory_bundles = { data: [stored], error: null };
    mocks.tables.inventory_bundle_components = {
      data: [{ id: 'component-1' }],
      error: null,
    };
    mocks.tables.inventory_storefront_listings = {
      data: [{ storefront_id: 'shop-1' }],
      error: null,
    };
  });

  it('refuses a new one in a shop with another currency', async () => {
    setCurrencies('VND', 'USD');

    await expect(createBundle('ws-1', bundle)).rejects.toBeInstanceOf(
      BundleCurrencyError
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('creates it when the currencies match', async () => {
    setCurrencies('VND', 'VND');

    await expect(createBundle('ws-1', bundle)).resolves.toMatchObject({
      id: 'bundle-1',
    });
  });

  it('refuses to activate one that such a shop lists', async () => {
    setCurrencies('VND', 'USD');

    await expect(
      updateBundle('ws-1', 'bundle-1', { status: 'active' })
    ).rejects.toBeInstanceOf(BundleCurrencyError);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(['paused', 'archived'] as const)(
    'can still be %s',
    async (status) => {
      setCurrencies('VND', 'USD');

      await expect(
        updateBundle('ws-1', 'bundle-1', { status })
      ).resolves.toMatchObject({ id: 'bundle-1' });
    }
  );

  it('can be repaired with a fixed price', async () => {
    setCurrencies('VND', 'USD');

    await expect(
      updateBundle('ws-1', 'bundle-1', {
        price: 500,
        pricingMode: 'fixed_price',
        status: 'active',
      })
    ).resolves.toMatchObject({ id: 'bundle-1' });
  });
});

describe('listing a bundle', () => {
  beforeEach(() => {
    mocks.tables.inventory_bundles = {
      data: [
        {
          category_candidate_scope: 'published_listings',
          id: 'bundle-1',
          pricing_mode: 'selected_items',
        },
      ],
      error: null,
    };
    mocks.tables.inventory_bundle_components = {
      data: [{ id: 'component-1' }],
      error: null,
    };
    mocks.tables.inventory_storefront_listings = {
      data: [
        {
          bundle_id: 'bundle-1',
          id: 'listing-1',
          listing_type: 'bundle',
          price: 500,
          status: 'draft',
          title: 'Kit',
        },
      ],
      error: null,
    };
    mocks.rpc.mockResolvedValue({
      data: [{ listing: { id: 'listing-1', variants: [] }, total_count: 1 }],
      error: null,
    });
  });

  it('refuses a new listing in a shop with another currency', async () => {
    setCurrencies('VND', 'USD');

    await expect(
      createStorefrontListing('ws-1', 'shop-1', {
        bundleId: 'bundle-1',
        listingType: 'bundle',
        price: 500,
        title: 'Kit',
      })
    ).rejects.toBeInstanceOf(BundleCurrencyError);
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it('refuses to publish an existing one', async () => {
    setCurrencies('VND', 'USD');

    await expect(
      updateStorefrontListing('ws-1', 'shop-1', 'listing-1', {
        status: 'published',
      })
    ).rejects.toBeInstanceOf(BundleCurrencyError);
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it('can still be archived', async () => {
    setCurrencies('VND', 'USD');

    await expect(
      updateStorefrontListing('ws-1', 'shop-1', 'listing-1', {
        status: 'archived',
      })
    ).resolves.toMatchObject({ id: 'listing-1' });
  });

  it('can be published when the currencies match', async () => {
    setCurrencies('VND', 'VND');

    await expect(
      updateStorefrontListing('ws-1', 'shop-1', 'listing-1', {
        status: 'published',
      })
    ).resolves.toMatchObject({ id: 'listing-1' });
  });
});
