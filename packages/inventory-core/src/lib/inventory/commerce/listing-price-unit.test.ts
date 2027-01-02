import { revalidateTag } from 'next/cache';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertListingPriceUnit,
  isPriceInWrongUnit,
  ListingChangedError,
  ListingPriceUnitError,
} from './listing-price-unit';
import { scheduleInventoryPolarProductArchive } from './polar-product-sync';
import {
  createStorefrontListing,
  updateStorefrontListing,
} from './repository-listings';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  deletes: vi.fn(),
  writes: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from,
    rpc,
    schema: () => ({ from, rpc }),
  }),
}));

vi.mock('./polar-product-sync', () => ({
  scheduleInventoryPolarProductArchive: vi.fn(),
  scheduleListingPolarSync: vi.fn(),
  scheduleVariantPolarSync: vi.fn(),
}));

const rpc = async () => ({
  data: [{ listing: { id: 'listing-1', title: 'Poster' }, total_count: 1 }],
  error: null,
});

type Row = Record<string, unknown>;

/**
 * A query over the rows of one table. An update finds its row among
 * `mocks.current`, which differs from `mocks.tables` after a change by
 * somebody else.
 */
function from(table: string) {
  const filters: [string, unknown][] = [];
  let written: Row | undefined;
  let deleting = false;
  let inserted = false;
  let newId = 'listing-1';
  const find = () => {
    const result = mocks.tables[table] ?? { data: null, error: null };
    if (result.error) return result;
    const rows = [
      ((written || deleting) && mocks.current[table]) || result.data || [],
    ].flat() as Row[];
    return {
      data:
        written || deleting
          ? rows.filter((row) =>
              filters.every(
                ([key, value]) => !(key in row) || row[key] === value
              )
            )
          : rows,
      error: null,
    };
  };
  const single = async () => {
    if (inserted) return { data: { id: newId }, error: null };
    const { data, error } = find();
    const row = [data].flat()[0] ?? null;
    if (written && row) mocks.writes(table, written);
    if (deleting && row) mocks.deletes(table, filters);
    return { data: row, error };
  };
  const query: Record<string, unknown> = {
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return query;
    },
    filter: (key: string, operator: string, value: unknown) => {
      if (operator === 'is' ? value !== null : operator !== 'eq') {
        throw new Error(`Unexpected filter ${operator}`);
      }
      filters.push([key, value]);
      return query;
    },
    in: (key: string, value: unknown) => {
      filters.push([key, value]);
      return query;
    },
    insert: (row: Row) => {
      inserted = true;
      mocks.writes(table, row);
      return query;
    },
    upsert: (row: Row) => {
      inserted = true;
      newId = String(row.name ?? row.label);
      mocks.writes(table, row);
      return query;
    },
    maybeSingle: single,
    single,
    delete: () => {
      deleting = true;
      return query;
    },
    // Lists and plain deletes are awaited without a last call.
    then: (resolve: (result: unknown) => void) => {
      if (deleting) mocks.deletes(table, filters);
      resolve(inserted ? { error: null } : find());
    },
    update: (row: Row) => {
      written = row;
      return query;
    },
  };
  for (const method of ['is', 'limit', 'select']) {
    query[method] = () => query;
  }
  return query;
}

function setShop(
  shop: { currency?: string; price?: number | null; workspace?: string } = {}
) {
  const { currency = 'USD', price = 12 } = shop;
  mocks.tables.inventory_storefronts = {
    data: { currency, id: 'shop-1', slug: 'shop' },
    error: null,
  };
  mocks.tables.workspace_configs = {
    data: { value: shop.workspace ?? currency },
    error: null,
  };
  mocks.tables.inventory_products = {
    data: { price, product_id: 'product-1' },
    error: null,
  };
}

const listing = {
  listingType: 'product' as const,
  productId: 'product-1',
  title: 'Poster',
  unitId: 'unit-1',
  warehouseId: 'warehouse-1',
};
type NewListing = Parameters<typeof createStorefrontListing>[2];
const create = (
  payload: Pick<NewListing, 'compareAtPrice' | 'price' | 'variants'>
) => createStorefrontListing('ws-1', 'shop-1', { ...listing, ...payload });
const update = (payload: Parameters<typeof updateStorefrontListing>[3]) =>
  updateStorefrontListing('ws-1', 'shop-1', 'listing-1', payload);

beforeEach(() => {
  mocks.writes.mockReset();
  mocks.deletes.mockReset();
  vi.mocked(scheduleInventoryPolarProductArchive).mockClear();
  vi.mocked(revalidateTag).mockClear();
  mocks.current = {};
  mocks.tables = {
    inventory_storefront_listings: {
      data: {
        bundle_id: null,
        compare_at_price: null,
        id: 'listing-1',
        listing_type: 'product',
        price: 12,
        product_id: 'product-1',
        status: 'published',
        title: 'Poster',
        unit_id: 'unit-1',
        warehouse_id: 'warehouse-1',
      },
      error: null,
    },
    workspace_products: { data: { id: 'product-1' }, error: null },
  };
  setShop();
});

describe('a listing price sent in whole units', () => {
  it.each([
    ['the stock price in dollars', { price: 12 }],
    ['twice the stock price in dollars', { price: 24 }],
    ['a compare-at price in dollars', { compareAtPrice: 15, price: 1200 }],
  ])('is refused for %s', async (_label, prices) => {
    await expect(create(prices)).rejects.toBeInstanceOf(ListingPriceUnitError);
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it.each([
    ['the right price', { price: 1200 }],
    ['a deep discount', { price: 25 }],
    ['a free product', { price: 0 }],
    ['a right compare-at price', { compareAtPrice: 1500, price: 1200 }],
  ])('does not stop %s', async (_label, prices) => {
    await create(prices);
    expect(mocks.writes).toHaveBeenCalledWith(
      'inventory_storefront_listings',
      expect.objectContaining({ price: prices.price })
    );
  });

  it.each([
    ['VND has no smaller unit', { currency: 'VND', price: 185_000 }, 185_000],
    ['the currencies differ', { price: 185_000, workspace: 'VND' }, 700],
    ['the product has no stock price', { price: null }, 12],
    ['the stock price is zero', { price: 0 }, 12],
  ])('is not checked when %s', async (_label, shop, price) => {
    setShop(shop);
    await create({ price });
    expect(mocks.writes).toHaveBeenCalled();
  });

  it.each(['workspace_configs', 'inventory_storefronts', 'inventory_products'])(
    'is not saved when %s cannot be read',
    async (table) => {
      mocks.tables[table] = { data: null, error: new Error('read failed') };
      await expect(create({ price: 12 })).rejects.toThrow('read failed');
      expect(mocks.writes).not.toHaveBeenCalled();
    }
  );
});

describe('an existing listing with a price that is too low', () => {
  it('can be paused, also when the same price is sent again', async () => {
    await update({ status: 'paused' });
    await update({ ...listing, price: 12, status: 'paused' });
    expect(mocks.writes).toHaveBeenCalledTimes(2);
  });

  it('gets no other price in the wrong unit', async () => {
    await expect(update({ price: 13 })).rejects.toBeInstanceOf(
      ListingPriceUnitError
    );
    await expect(update({ compareAtPrice: 15 })).rejects.toBeInstanceOf(
      ListingPriceUnitError
    );
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it('cannot take its price along to other stock', async () => {
    await expect(update({ unitId: 'unit-2' })).rejects.toBeInstanceOf(
      ListingPriceUnitError
    );
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it('takes the right price', async () => {
    await update({ price: 1200 });
    expect(mocks.writes).toHaveBeenCalledWith(
      'inventory_storefront_listings',
      expect.objectContaining({ price: 1200 })
    );
  });
});

describe('the stock of a price', () => {
  const check = () =>
    assertListingPriceUnit('ws-1', 'shop-1', {
      ...listing,
      listingType: 'product',
      price: 1200,
    });

  it('must still exist when its price is read', async () => {
    mocks.tables.inventory_products = { data: null, error: null };
    await expect(check()).rejects.toThrow(
      'Invalid inventory listing product target'
    );
  });

  it('must be readable when its price is read', async () => {
    mocks.tables.inventory_products = { data: null, error: new Error('lost') };
    await expect(check()).rejects.toThrow('lost');
  });
});

describe('the limit of a price', () => {
  it.each([
    ['USD', 12, 24, true],
    ['USD', 12, 25, false],
    ['USD', 0.49, 1, false],
    ['USD', 0.5, 1, true],
    ['USD', '12.50', 25, true],
    ['KWD', 12, 240, true],
    ['KWD', 12, 241, false],
    ['VND', 185_000, 1, false],
    ['USD', 12, 0, false],
    ['USD', null, 1, false],
  ])('%s: stock %s, listing %s', (currency, stock, price, refused) => {
    expect(isPriceInWrongUnit(price, stock, currency)).toBe(refused);
  });
});

describe('a listing that somebody else changes at the same time', () => {
  const stored = () =>
    mocks.tables.inventory_storefront_listings?.data as Record<string, unknown>;

  it.each([
    ['price', { price: 1200 }],
    ['compare-at price', { compare_at_price: 1500 }],
    ['stock', { unit_id: 'unit-2' }],
  ])('keeps the other new %s', async (_label, change) => {
    mocks.current.inventory_storefront_listings = { ...stored(), ...change };
    for (const payload of [
      // The form sends the price it was opened with.
      { ...listing, price: 12, title: 'New' },
      { price: 1300 },
      { compareAtPrice: null },
    ]) {
      await expect(update(payload)).rejects.toBeInstanceOf(ListingChangedError);
    }
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it.each(['paused', 'archived'] as const)(
    'can still be %s',
    async (status) => {
      mocks.current.inventory_storefront_listings = {
        ...stored(),
        price: 1200,
      };
      await update({ status });
      expect(mocks.writes).toHaveBeenCalledExactlyOnceWith(
        'inventory_storefront_listings',
        { status, updated_at: expect.any(String) }
      );
    }
  );

  it('can lose its compare-at price when nobody changed it', async () => {
    stored().compare_at_price = 15;
    await update({ compareAtPrice: null });
    expect(mocks.writes).toHaveBeenCalledWith(
      'inventory_storefront_listings',
      expect.objectContaining({ compare_at_price: null })
    );
  });
});

describe('a variant with its own price', () => {
  const variant = {
    id: 'variant-1',
    productId: 'product-1',
    unitId: 'unit-1',
    warehouseId: 'warehouse-1',
  };
  const row = {
    compare_at_price: null,
    id: 'variant-1',
    polar_product_id: null,
    price: 12,
    product_id: 'product-1',
    unit_id: 'unit-1',
    warehouse_id: 'warehouse-1',
  };
  const table = 'inventory_storefront_listing_variants';
  beforeEach(() => {
    mocks.tables[table] = { data: [row], error: null };
  });

  it.each([
    ['price', { price: 13 }],
    ['compare-at price', { compareAtPrice: 15, price: 12 }],
    ['stock with the old price', { price: 12, unitId: 'unit-2' }],
    ['ID', { id: 'variant-2', price: 12 }],
  ])('saves nothing when a new %s is wrong', async (_label, change) => {
    await expect(
      update({ title: 'New', variants: [{ ...variant, ...change }] })
    ).rejects.toBeInstanceOf(ListingPriceUnitError);
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it('is checked on a new listing too', async () => {
    await expect(
      create({ price: 1200, variants: [{ ...variant, price: 12 }] })
    ).rejects.toBeInstanceOf(ListingPriceUnitError);
    expect(mocks.writes).not.toHaveBeenCalled();
  });

  it.each([
    ['its stored price', 12],
    ['the right price', 1200],
    ['no charge', 0],
    ['the price of the listing', null],
  ])('can be saved with %s', async (_label, price) => {
    await update({ variants: [{ ...variant, price }] });
    expect(mocks.writes).toHaveBeenCalledWith(
      table,
      expect.objectContaining({ price })
    );
  });

  const options = [{ name: 'Size', values: [{ label: 'M' }] }];
  const withOptions = {
    options,
    variants: [{ ...variant, optionValueLabels: { Size: 'M' }, price: 12 }],
  };

  const groups = 'inventory_listing_option_groups';
  const values = 'inventory_listing_option_values';
  const links = 'inventory_listing_variant_option_values';
  const changed = [
    ['price', [{ ...row, price: 1200 }]],
    ['stock', [{ ...row, unit_id: 'unit-2' }]],
  ] as const;
  beforeEach(() => {
    mocks.tables[groups] = {
      data: [{ id: 'Color' }, { id: 'Size' }],
      error: null,
    };
    mocks.tables[values] = { data: [{ id: 'L' }, { id: 'M' }], error: null };
  });

  it('removes old options only after it has its own', async () => {
    await update(withOptions);
    expect(mocks.writes.mock.calls.map(([name]) => name)).toEqual([
      'inventory_storefront_listings',
      groups,
      values,
      table,
      links,
    ]);
    expect(mocks.deletes.mock.calls).toEqual([
      [links, [['variant_id', 'variant-1']]],
      [
        values,
        [
          ['listing_id', 'listing-1'],
          ['id', ['L']],
        ],
      ],
      [
        groups,
        [
          ['listing_id', 'listing-1'],
          ['id', ['Color']],
        ],
      ],
    ]);
  });

  it.each(changed)(
    'keeps the new %s and all options set by somebody else',
    async (_label, rows) => {
      mocks.current[table] = rows;
      await expect(update(withOptions)).rejects.toBeInstanceOf(
        ListingChangedError
      );
      expect(mocks.writes).not.toHaveBeenCalledWith(table, expect.anything());
      expect(mocks.deletes).not.toHaveBeenCalled();
      expect(revalidateTag).toHaveBeenCalled();
    }
  );

  it('gets its new stock and option together when another variant was changed', async () => {
    const other = { ...row, id: 'variant-2', unit_id: 'unit-2' };
    mocks.tables[table] = { data: [row, other], error: null };
    mocks.current[table] = [row, { ...other, price: 1200 }];
    await expect(
      update({
        options: [{ name: 'Color', values: [{ label: 'Green' }] }],
        variants: [
          {
            ...variant,
            optionValueLabels: { Color: 'Green' },
            price: 1200,
            unitId: 'unit-3',
          },
          { ...variant, id: 'variant-2', price: 12, unitId: 'unit-2' },
        ],
      })
    ).rejects.toBeInstanceOf(ListingChangedError);
    expect(mocks.writes).toHaveBeenCalledWith(
      table,
      expect.objectContaining({ unit_id: 'unit-3' })
    );
    expect(mocks.writes).toHaveBeenCalledWith(links, [
      expect.objectContaining({ value_id: 'Green', variant_id: 'variant-1' }),
    ]);
    // Only the links of the saved variant were replaced.
    expect(mocks.deletes.mock.calls).toEqual([
      [links, [['variant_id', 'variant-1']]],
    ]);
  });

  it('keeps the options of a variant that somebody else has just added', async () => {
    mocks.writes.mockImplementation((name) => {
      if (name !== table) return;
      mocks.tables[table] = { data: [row, { ...row, id: 'new' }], error: null };
    });
    await expect(update(withOptions)).rejects.toBeInstanceOf(
      ListingChangedError
    );
    expect(mocks.deletes).toHaveBeenCalledExactlyOnceWith(links, [
      ['variant_id', 'variant-1'],
    ]);
  });

  it('is removed with its Polar product', async () => {
    mocks.tables[table] = {
      data: [{ ...row, polar_product_id: 'polar-1' }],
      error: null,
    };
    mocks.deletes.mockImplementation((name) => {
      if (name === table) mocks.tables[table] = { data: [], error: null };
    });
    await update({ variants: [] });
    expect(mocks.deletes).toHaveBeenCalledWith(table, expect.anything());
    expect(scheduleInventoryPolarProductArchive).toHaveBeenCalledWith(
      expect.objectContaining({ polarProductId: 'polar-1' })
    );
  });

  it('is not removed after a price change by somebody else', async () => {
    mocks.tables[table] = {
      data: [{ ...row, polar_product_id: 'polar-1' }],
      error: null,
    };
    mocks.current[table] = [{ ...row, price: 1200 }];
    await expect(update({ options, variants: [] })).rejects.toBeInstanceOf(
      ListingChangedError
    );
    expect(mocks.deletes).not.toHaveBeenCalled();
    expect(scheduleInventoryPolarProductArchive).not.toHaveBeenCalledWith(
      expect.objectContaining({ polarProductId: 'polar-1' })
    );
  });
});
