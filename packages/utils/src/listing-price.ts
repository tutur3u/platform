/**
 * The one way to turn an Inventory price into a storefront listing price.
 *
 * Inventory stores prices as decimal **major** units. Listings, checkouts and
 * payment providers use integer **minor** units of the storefront currency. A
 * missing, zero or unusable price is reported as such and never becomes 0.
 */

import { majorToMinor } from './money';

export interface ListingStockRow {
  amount: number | null;
  created_at?: string | null;
  price: number | string | null;
  unit_id: string;
  warehouse_id: string;
}

export type ListingPriceResult<Row extends ListingStockRow> =
  | { ok: true; price: number; stock: Row }
  | { ok: false; reason: 'conflict' | 'missing' };

/**
 * Convert an Inventory price to a listing price in minor units. Returns null
 * when there is no price above zero to sell at.
 */
export function toListingPrice(
  priceMajor: number | string | null | undefined,
  currency: string
): number | null {
  const major = Number(priceMajor ?? Number.NaN);
  if (!Number.isFinite(major) || major <= 0) return null;

  const minor = majorToMinor(major, currency);
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

function compareText(left: string, right: string) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function compareStockRows(left: ListingStockRow, right: ListingStockRow) {
  const leftSoldOut = left.amount !== null && left.amount <= 0 ? 1 : 0;
  const rightSoldOut = right.amount !== null && right.amount <= 0 ? 1 : 0;
  if (leftSoldOut !== rightSoldOut) return leftSoldOut - rightSoldOut;

  if (left.created_at !== right.created_at) {
    if (!left.created_at) return 1;
    if (!right.created_at) return -1;
    return compareText(left.created_at, right.created_at);
  }

  return (
    compareText(left.unit_id, right.unit_id) ||
    compareText(left.warehouse_id, right.warehouse_id)
  );
}

/**
 * Pick the stock row a listing sells: sellable first, then oldest. Same order
 * as `private.bulk_create_inventory_storefront_listings_from_stock`.
 */
export function getPreferredStockRow<Row extends ListingStockRow>(
  rows: readonly Row[]
): Row | null {
  return [...rows].sort(compareStockRows)[0] ?? null;
}

/**
 * Resolve the price for a listing that goes live without a person reviewing
 * it. Stock rows with different prices are a conflict, because only a person
 * can say which one the shop should charge.
 */
export function resolveListingPrice<Row extends ListingStockRow>(
  rows: readonly Row[],
  currency: string
): ListingPriceResult<Row> {
  const stock = getPreferredStockRow(rows);
  if (!stock) return { ok: false, reason: 'missing' };

  const price = toListingPrice(stock.price, currency);
  if (rows.some((row) => toListingPrice(row.price, currency) !== price)) {
    return { ok: false, reason: 'conflict' };
  }
  if (price === null) return { ok: false, reason: 'missing' };

  return { ok: true, price, stock };
}
