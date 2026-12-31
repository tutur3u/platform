import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateStorefront } from './repository-storefronts';

vi.mock('server-only', () => ({}));

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  beforeUpdate: null as null | (() => void),
  failing: new Set<string>(),
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

/** A small in-memory stand-in for the query builder used by the repository. */
function from(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let change: Row | null = null;
  let max = 1000;
  const run = () => {
    if (db.failing.has(table)) {
      return { count: null, data: null, error: { message: 'read failed' } };
    }
    if (change) db.beforeUpdate?.();
    const rows = (db.tables[table] ?? []).filter((row) =>
      filters.every((matches) => matches(row))
    );
    if (change) for (const row of rows) Object.assign(row, change);
    return { count: rows.length, data: rows.slice(0, max), error: null };
  };
  const query = {
    eq: (key: string, value: unknown) => {
      filters.push((row) => row[key] === value);
      return query;
    },
    in: () => query,
    is: (key: string, value: unknown) => {
      filters.push((row) => (row[key] ?? null) === value);
      return query;
    },
    limit: (count: number) => {
      max = count;
      return query;
    },
    match: (expected: Row) => {
      for (const [key, value] of Object.entries(expected)) query.eq(key, value);
      return query;
    },
    maybeSingle: async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    },
    order: () => query,
    select: () => query,
    // oxlint-disable-next-line unicorn/no-thenable -- a query is awaited
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(run()).then(resolve),
    update: (values: Row) => {
      change = values;
      return query;
    },
  };
  return query;
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ from }) }),
}));
vi.mock('./public-storefront', () => ({ revalidatePublicStorefront: vi.fn() }));

const shop = () => db.tables.inventory_storefronts?.[0];

describe('changing the currency of a storefront', () => {
  beforeEach(() => {
    db.beforeUpdate = null;
    db.failing.clear();
    db.tables = {
      inventory_bundles: [
        { id: 'other-bundle', price: 9, storefront_id: 'shop-2' },
      ],
      inventory_storefront_listings: [
        { id: 'other-listing', price: 9, storefront_id: 'shop-2' },
      ],
      inventory_storefronts: [
        {
          currency: 'VND',
          id: 'shop-1',
          name: 'Shop',
          slug: 'shop',
          ws_id: 'ws-1',
        },
      ],
    };
  });

  it.each(['draft', 'published', 'paused', 'archived'])(
    'refuses it while the storefront has a %s listing',
    async (status) => {
      db.tables.inventory_storefront_listings?.push({
        id: 'listing-1',
        price: 185_000,
        status,
        storefront_id: 'shop-1',
      });

      await expect(
        updateStorefront('ws-1', 'shop-1', { currency: 'USD', name: 'New' })
      ).rejects.toMatchObject({ code: 'storefront_currency_has_prices' });
      expect(shop()).toMatchObject({ currency: 'VND', name: 'Shop' });
    }
  );

  it('refuses it while the storefront has a bundle', async () => {
    db.tables.inventory_bundles?.push({
      id: 'bundle-1',
      price: 185_000,
      storefront_id: 'shop-1',
    });

    await expect(
      updateStorefront('ws-1', 'shop-1', { currency: 'USD' })
    ).rejects.toMatchObject({ code: 'storefront_currency_has_prices' });
    expect(shop()).toMatchObject({ currency: 'VND' });
  });

  it.each(['inventory_storefront_listings', 'inventory_bundles'])(
    'changes nothing when %s cannot be read',
    async (table) => {
      db.failing.add(table);

      await expect(
        updateStorefront('ws-1', 'shop-1', { currency: 'USD' })
      ).rejects.toMatchObject({ message: 'read failed' });
      expect(shop()).toMatchObject({ currency: 'VND' });
    }
  );

  it.each(['ISK', 'UGX'] as const)('refuses a change to %s', async (code) => {
    await expect(
      updateStorefront('ws-1', 'shop-1', { currency: code })
    ).rejects.toMatchObject({ code: 'storefront_currency_unsupported' });
    expect(shop()).toMatchObject({ currency: 'VND' });
  });

  it('refuses it when the currency changed in the meantime', async () => {
    db.beforeUpdate = () => {
      Object.assign(shop() ?? {}, { currency: 'EUR' });
    };

    await expect(
      updateStorefront('ws-1', 'shop-1', { currency: 'USD' })
    ).rejects.toMatchObject({ code: 'storefront_currency_changed' });
    expect(shop()).toMatchObject({ currency: 'EUR' });
  });

  it('allows it for a storefront without listings and bundles', async () => {
    await expect(
      updateStorefront('ws-1', 'shop-1', { currency: 'USD' })
    ).resolves.toMatchObject({ currency: 'USD' });
  });

  it('saves other changes of a storefront with prices', async () => {
    Object.assign(shop() ?? {}, { currency: 'ISK' });
    db.tables.inventory_storefront_listings?.push({
      id: 'listing-1',
      price: 1500,
      storefront_id: 'shop-1',
    });

    await expect(
      updateStorefront('ws-1', 'shop-1', { currency: 'ISK', name: 'New' })
    ).resolves.toMatchObject({ currency: 'ISK', name: 'New' });
    await expect(
      updateStorefront('ws-1', 'shop-1', { name: 'Newer' })
    ).resolves.toMatchObject({ name: 'Newer' });
  });

  it('does not reach a storefront of another workspace', async () => {
    await expect(
      updateStorefront('ws-2', 'shop-1', { currency: 'USD' })
    ).resolves.toBeNull();
    expect(shop()).toMatchObject({ currency: 'VND' });
  });
});
