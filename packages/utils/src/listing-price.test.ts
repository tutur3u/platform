import { describe, expect, it } from 'vitest';
import {
  getPreferredStockRow,
  type ListingStockRow,
  resolveListingPrice,
  toListingPrice,
} from './listing-price';

const row = (overrides: Partial<ListingStockRow> = {}): ListingStockRow => ({
  amount: 5,
  created_at: '2026-01-01T00:00:00+00:00',
  price: 10.81,
  unit_id: 'unit-1',
  warehouse_id: 'warehouse-1',
  ...overrides,
});

describe('toListingPrice', () => {
  it('converts major units to the minor units of the currency', () => {
    expect(toListingPrice(10.81, 'USD')).toBe(1081);
    expect(toListingPrice('10.810000', 'USD')).toBe(1081);
    expect(toListingPrice(185_000, 'VND')).toBe(185_000);
  });

  it.each([
    null,
    undefined,
    '',
    'abc',
    0,
    -5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    0.001,
  ])('has no listing price for %s', (value) => {
    expect(toListingPrice(value, 'USD')).toBeNull();
  });
});

describe('getPreferredStockRow', () => {
  it('prefers sellable stock, then the oldest row', () => {
    const soldOut = row({ amount: 0, created_at: '2025-01-01T00:00:00+00:00' });
    const newer = row({ created_at: '2026-03-01T00:00:00+00:00' });
    const older = row({ created_at: '2026-02-01T00:00:00+00:00' });
    const undated = row({ created_at: null });

    expect(getPreferredStockRow([soldOut, undated, newer, older])).toBe(older);
    expect(getPreferredStockRow([soldOut])).toBe(soldOut);
    expect(getPreferredStockRow([])).toBeNull();
  });

  it('treats untracked stock as sellable', () => {
    const untracked = row({ amount: null });
    expect(getPreferredStockRow([row({ amount: 0 }), untracked])).toBe(
      untracked
    );
  });
});

describe('resolveListingPrice', () => {
  it('returns the price together with the stock row it belongs to', () => {
    const soldOut = row({ amount: 0, warehouse_id: 'warehouse-0' });
    const sellable = row();
    expect(resolveListingPrice([soldOut, sellable], 'USD')).toEqual({
      ok: true,
      price: 1081,
      stock: sellable,
    });
  });

  it('reports a missing price', () => {
    for (const rows of [[], [row({ price: null })], [row({ price: 0 })]]) {
      expect(resolveListingPrice(rows, 'USD')).toEqual({
        ok: false,
        reason: 'missing',
      });
    }
  });

  it('reports stock rows with different prices in either order', () => {
    const cheap = row({ price: 10 });
    const expensive = row({ price: 15, unit_id: 'unit-2' });
    const unpriced = row({ price: 0, unit_id: 'unit-3' });
    for (const rows of [
      [cheap, expensive],
      [expensive, cheap],
      [cheap, unpriced],
      [unpriced, cheap],
    ]) {
      expect(resolveListingPrice(rows, 'USD')).toEqual({
        ok: false,
        reason: 'conflict',
      });
    }
  });
});
