import { addDays, daysBetween } from '@tuturuuu/finance-core/instruments';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  InstrumentSeries,
  LotValuationItem,
  RateChangeItem,
  ValuationResponse,
} from './types';

export interface PurchaseLine {
  lot: InstrumentLotRow;
  valuation: LotValuationItem | null;
}

/** Everything still held from one bank product bought on one day. */
export interface Purchase {
  key: string;
  lines: PurchaseLine[];
  product: InstrumentProduct | null;
  purchaseDate: string;
}

export interface PurchaseChange {
  date: string;
  kind: 'drop' | 'rise';
  lines: Array<{ change: RateChangeItem; lot: InstrumentLotRow }>;
  purchase: Purchase;
  rateAfter: number;
  rateBefore: number;
}

/** Changes this close compete for the main card, and a drop goes first. */
export const SOON_DAYS = 30;

/** Held certificates by purchase, newest first. */
export function groupPurchases(
  lots: InstrumentLotRow[],
  products: InstrumentProduct[],
  valuation: ValuationResponse | null
): Purchase[] {
  const priced = new Map(valuation?.lots.map((item) => [item.lotId, item]));
  const purchases = new Map<string, Purchase>();
  for (const lot of lots) {
    if (lot.status !== 'holding') continue;
    const key = `${lot.product_id}:${lot.purchase_date}`;
    const purchase = purchases.get(key) ?? {
      key,
      lines: [],
      product: products.find((p) => p.id === lot.product_id) ?? null,
      purchaseDate: lot.purchase_date,
    };
    purchase.lines.push({ lot, valuation: priced.get(lot.id) ?? null });
    purchases.set(key, purchase);
  }
  return [...purchases.values()].sort((a, b) =>
    b.purchaseDate.localeCompare(a.purchaseDate)
  );
}

/** Every rate change ahead, nearest first, once for each purchase and day. */
export function upcomingChanges(purchases: Purchase[]): PurchaseChange[] {
  const changes = new Map<string, PurchaseChange>();
  for (const purchase of purchases) {
    for (const { lot, valuation } of purchase.lines) {
      if (lot.is_redacted || valuation?.isRedacted) continue;
      for (const change of valuation?.rateChanges ?? []) {
        // Lines in different tiers change on the same day to different rates.
        const key = [
          purchase.key,
          change.date,
          change.rateBefore,
          change.rateAfter,
        ].join(':');
        const entry = changes.get(key) ?? {
          date: change.date,
          kind: change.kind,
          lines: [],
          purchase,
          rateAfter: change.rateAfter,
          rateBefore: change.rateBefore,
        };
        entry.lines.push({ change, lot });
        changes.set(key, entry);
      }
    }
  }
  return [...changes.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** The change to show first: a drop that is close, else the nearest change. */
export function mainChange(
  changes: PurchaseChange[],
  asOf: string
): PurchaseChange | null {
  const soon = addDays(asOf, SOON_DAYS);
  return (
    changes.find((c) => c.kind === 'drop' && c.date <= soon) ??
    changes[0] ??
    null
  );
}

/** A later rate of the same certificates that beats both rates of a change. */
export function bestLaterChange(
  changes: PurchaseChange[],
  main: PurchaseChange
): PurchaseChange | null {
  const lots = new Set(main.lines.map(({ lot }) => lot.id));
  let best: PurchaseChange | null = null;
  for (const change of changes) {
    if (change.date <= main.date) continue;
    if (!change.lines.some(({ lot }) => lots.has(lot.id))) continue;
    const toBeat = best?.rateAfter ?? Math.max(main.rateBefore, main.rateAfter);
    if (change.rateAfter > toBeat) best = change;
  }
  return best;
}

/** A change is dated on the first day of the new rate. */
export const lastDayBefore = (date: string) => addDays(date, -1);

/** Dates this far away need their year to be clear. */
export const needsYear = (date: string, asOf: string) =>
  daysBetween(asOf, date) > 300;

/** No bank pays interest within a month of the purchase. */
const SHORTEST_INTEREST_PERIOD = 28;

/**
 * Whether the bank may already have paid interest that is not entered here.
 * Without a payment schedule only a recorded payment settles it.
 */
export function interestMayBeMissing(
  lot: InstrumentLotRow,
  series: InstrumentSeries[],
  asOf: string
): boolean {
  if (lot.status !== 'holding' || lot.is_redacted) return false;
  const received = lot.coupons.filter((c) => c.status === 'received').length;
  const schedule =
    series.find((item) => item.id === lot.series_id)?.coupon_dates ?? [];
  if (schedule.length === 0) {
    return (
      received === 0 &&
      daysBetween(lot.purchase_date, asOf) >= SHORTEST_INTEREST_PERIOD
    );
  }
  const due = schedule.filter(
    ({ pay_date }) => pay_date > lot.purchase_date && pay_date <= asOf
  ).length;
  return received < due;
}
