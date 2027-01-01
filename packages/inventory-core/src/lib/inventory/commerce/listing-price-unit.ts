import 'server-only';

import type { InventoryStorefrontListingPayload } from '@tuturuuu/internal-api/inventory';
import { toListingPrice } from '@tuturuuu/utils/listing-price';
import { getMinorUnitFactor } from '@tuturuuu/utils/money';
import { createPrivateInventoryClient } from './repository-shared';
import { canListAtStockPrice } from './stock-currency';

/** A price of at most 1/50 of the stock price is a unit mistake. */
const LOWEST_SHARE_OF_STOCK_PRICE = 50;

/**
 * The listing price is so far below the stock price that it was sent in whole
 * units instead of the currency's smallest unit.
 */
export class ListingPriceUnitError extends Error {
  readonly code = 'listing_price_unit_mismatch';

  constructor() {
    super(
      "This price is at least 98% below the product's stock price, so it was probably sent in the wrong unit. Nothing was saved. Check the price on the web."
    );
    this.name = 'ListingPriceUnitError';
  }
}

/** Somebody else changed the price or stock after it was checked. */
export class ListingChangedError extends Error {
  readonly code = 'listing_changed';

  constructor() {
    super(
      'This listing was changed at the same time. Reload it and try again.'
    );
    this.name = 'ListingChangedError';
  }
}

/** The prices of a listing or variant and the stock that they belong to. */
export type StoredPrice = {
  compareAtPrice: number | null;
  price: number | null;
  productId: string | null;
  unitId: string | null;
  warehouseId: string | null;
};

type PriceInput = {
  [Field in keyof StoredPrice]?: StoredPrice[Field];
};

/** Zero stays allowed, because a product may be given away. */
export function isPriceInWrongUnit(
  price: number | null | undefined,
  stockPrice: number | string | null,
  currency: string
) {
  if (!price || getMinorUnitFactor(currency) === 1) return false;
  const expected = toListingPrice(stockPrice, currency);
  return expected !== null && price * LOWEST_SHARE_OF_STOCK_PRICE <= expected;
}

/**
 * The prices that need a check. A price already stored for the same stock
 * needs none, so the listing can still be paused, archived or edited.
 */
export function getNewPrices(next: PriceInput, stored?: StoredPrice) {
  const sameStock =
    stored?.productId === next.productId &&
    stored?.unitId === next.unitId &&
    stored?.warehouseId === next.warehouseId;
  return (['price', 'compareAtPrice'] as const)
    .filter((field) => !sameStock || next[field] !== stored?.[field])
    .map((field) => next[field])
    .filter((price): price is number => Boolean(price));
}

/** Limits an update to a row that still has the price and stock checked. */
export function onlyIfPriceUnchanged<
  Query extends {
    filter(column: string, operator: string, value: unknown): unknown;
  },
>(query: Query, stored: StoredPrice): Query {
  const columns = {
    compare_at_price: stored.compareAtPrice,
    price: stored.price,
    product_id: stored.productId,
    unit_id: stored.unitId,
    warehouse_id: stored.warehouseId,
  };
  return Object.entries(columns).reduce(
    (limited, [column, value]) =>
      limited.filter(column, value === null ? 'is' : 'eq', value) as Query,
    query
  );
}

/** Refuses prices that look like whole units of the storefront's currency. */
export async function assertPriceUnit(
  wsId: string,
  storefrontId: string,
  prices: number[],
  stockPrice: number | string | null
) {
  if (!prices.length) return;

  const { inventory, sbAdmin } = await createPrivateInventoryClient();
  const { data: storefront, error } = await inventory
    .from('inventory_storefronts')
    .select('currency')
    .eq('id', storefrontId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw error;
  if (!storefront) throw new Error('Invalid inventory storefront target');

  const currency = String(storefront.currency);
  if (
    !prices.some((price) => isPriceInWrongUnit(price, stockPrice, currency))
  ) {
    return;
  }
  // Prices in two currencies can't be compared.
  if (await canListAtStockPrice(wsId, currency, sbAdmin)) {
    throw new ListingPriceUnitError();
  }
}

/** Checks the new prices of a product listing. */
export async function assertListingPriceUnit(
  wsId: string,
  storefrontId: string,
  listing: InventoryStorefrontListingPayload,
  stored?: StoredPrice
) {
  const prices = getNewPrices(listing, stored);
  if ((listing.listingType ?? 'product') !== 'product' || !prices.length) {
    return;
  }

  const { inventory } = await createPrivateInventoryClient();
  const { data: stock, error } = await inventory
    .from('inventory_products')
    .select('price')
    .eq('product_id', listing.productId ?? '')
    .eq('unit_id', listing.unitId ?? '')
    .eq('warehouse_id', listing.warehouseId ?? '')
    .maybeSingle();
  if (error) throw error;
  if (!stock) throw new Error('Invalid inventory listing product target');

  await assertPriceUnit(wsId, storefrontId, prices, stock.price);
}
