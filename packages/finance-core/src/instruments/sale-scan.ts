import { fromDayNumber, toDayNumber } from './dates';
import type { LotContext, PlanOptions } from './optimiser';
import { lastBandDay, rateFor } from './rate-table';
import {
  assertCoupon,
  certificatePrice,
  certificateReturn,
  saleBreakdown,
} from './valuation';

export interface ScannedCoupon {
  payDay: number;
  amountPerCertificate: number;
}

export interface SaleScan {
  /** First and last days held a sale can happen; empty when last < first. */
  firstDay: number;
  lastDay: number;
  buyDay: number;
  /** Coupons paid after purchase, in the order the lot lists them. */
  coupons: ScannedCoupon[];
  /** Whole-lot proceeds after `daysHeld` days. Call with rising days only. */
  proceedsAt(daysHeld: number): number;
}

function safeAmount(amount: number): number {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError('The sale amounts exceed the safe integer range.');
  }
  return amount;
}

/** Days held a sale of this lot can happen on: from the start to the horizon,
 * capped at the table's last band. */
export function saleDayRange(
  ctx: LotContext,
  opts: PlanOptions
): { buyDay: number; firstDay: number; lastDay: number } {
  const buyDay = toDayNumber(ctx.lot.purchaseDate);
  return {
    buyDay,
    firstDay: Math.max(0, toDayNumber(opts.from) - buyDay),
    lastDay: Math.min(
      toDayNumber(opts.horizon) - buyDay,
      lastBandDay(ctx.table)
    ),
  };
}

/**
 * Prices the whole lot on consecutive days with the same results as
 * `saleBreakdown`, parsing each date once instead of on every day.
 */
export function createSaleScan(ctx: LotContext, opts: PlanOptions): SaleScan {
  const { lot, table } = ctx;
  const { buyDay, firstDay, lastDay } = saleDayRange(ctx, opts);
  const coupons = ctx.coupons
    .map((c) => ({ source: c, payDay: toDayNumber(c.payDate) }))
    .filter((c) => c.payDay > buyDay);
  if (lastDay >= firstDay) {
    // Checks the lot, its pinned table and its tier once for the whole scan.
    saleBreakdown(lot, table, ctx.coupons, fromDayNumber(buyDay + firstDay));
    for (const c of coupons) {
      if (c.payDay <= buyDay + lastDay) assertCoupon(c.source);
    }
  }
  const listed = coupons.map(({ payDay, source }) => ({
    payDay,
    amountPerCertificate: source.amountPerCertificate,
  }));
  const byDate = [...listed].sort((a, b) => a.payDay - b.payDay);
  const price = certificatePrice(lot);
  const principal = lot.quantity * price;
  let next = 0;
  let couponsPerCertificate = 0;

  return {
    firstDay,
    lastDay,
    buyDay,
    coupons: listed,
    proceedsAt(daysHeld) {
      for (
        let c = byDate[next];
        c && c.payDay <= buyDay + daysHeld;
        c = byDate[++next]
      ) {
        couponsPerCertificate += c.amountPerCertificate;
      }
      const rate = rateFor(table, lot.tierIndex, daysHeld);
      const tableReturn = safeAmount(
        lot.quantity * certificateReturn(price, rate, daysHeld)
      );
      const netted = safeAmount(lot.quantity * couponsPerCertificate);
      // Subtract first: both steps stay exact whenever the result is safe.
      return safeAmount(safeAmount(principal) - netted + tableReturn);
    },
  };
}
