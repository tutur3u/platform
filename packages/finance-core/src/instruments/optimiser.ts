import { addDays, daysBetween, toDayNumber } from './dates';
import { lastBandDay } from './rate-table';
import { couponsReceived, lastSaleDate, saleBreakdown } from './valuation';
import type { CouponPayment, InstrumentLot, IsoDate, RateTable } from './types';

/**
 * A lot with what the optimiser needs: its pinned table and its coupon
 * schedule (received and projected). Lots are independent: the tier is fixed
 * per lot, so selling lots together never changes the rate.
 */
export interface LotContext {
  lot: InstrumentLot;
  table: RateTable;
  coupons: CouponPayment[];
}

export interface PlanOptions {
  /** First day a sale can happen (normally today). */
  from: IsoDate;
  /** Date the plan is measured at. */
  horizon: IsoDate;
  /** What cash earns elsewhere, hundredths of a percent a year, simple. */
  alternativeRate: number;
}

/** Simple growth at `rate` (hundredths of a percent a year), ACT/365. */
export function growAtRate(
  amount: number,
  rate: number,
  from: IsoDate,
  to: IsoDate
): number {
  const days = Math.max(0, daysBetween(from, to));
  return amount * (1 + (rate / 10_000) * (days / 365));
}

/**
 * Cash at the horizon from selling `quantity` certificates on `saleDate`:
 * proceeds plus coupons paid after `opts.from`, each reinvested at the
 * alternative rate. Coupons paid on or before `opts.from` are sunk (the same
 * in every plan) and left out.
 */
export function terminalValue(
  ctx: LotContext,
  saleDate: IsoDate,
  opts: PlanOptions,
  quantity: number = ctx.lot.quantity
): number {
  const sale = saleBreakdown(
    ctx.lot,
    ctx.table,
    ctx.coupons,
    saleDate,
    quantity
  );
  let value = growAtRate(
    sale.proceeds,
    opts.alternativeRate,
    saleDate,
    opts.horizon
  );
  const from = toDayNumber(opts.from);
  for (const c of couponsReceived(ctx.lot, ctx.coupons, saleDate)) {
    if (toDayNumber(c.payDate) > from) {
      value += growAtRate(
        quantity * c.amountPerCertificate,
        opts.alternativeRate,
        c.payDate,
        opts.horizon
      );
    }
  }
  return value;
}

/**
 * Every day held from the start (or the purchase, if later) to the horizon,
 * capped at the table's last band. Proceeds reinvested at the alternative
 * rate make value non-linear inside a band, and coupons step it, so the scan
 * is exhaustive (at most one band table's length per lot).
 */
export function candidateDays(ctx: LotContext, opts: PlanOptions): number[] {
  const lo = Math.max(0, daysBetween(ctx.lot.purchaseDate, opts.from));
  const hi = Math.min(
    daysBetween(ctx.lot.purchaseDate, opts.horizon),
    lastBandDay(ctx.table)
  );
  if (hi < lo) return [];
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

export interface BestSale {
  saleDate: IsoDate;
  daysHeld: number;
  value: number;
}

/** True when the lot's table no longer prices a sale on `opts.from`. */
export function isPastLastBand(ctx: LotContext, opts: PlanOptions): boolean {
  return daysBetween(ctx.lot.purchaseDate, opts.from) > lastBandDay(ctx.table);
}

/**
 * Best day to sell the whole lot, by cash at the horizon. Ties go earlier.
 * Throws, naming the lot, when it is already past its last band.
 */
export function bestSale(ctx: LotContext, opts: PlanOptions): BestSale {
  if (isPastLastBand(ctx, opts)) {
    throw new RangeError(
      `Lot ${ctx.lot.id} is past its last band (sell-by ${lastSaleDate(ctx.lot, ctx.table)}).`
    );
  }
  let best: BestSale | undefined;
  for (const day of candidateDays(ctx, opts)) {
    const saleDate = addDays(ctx.lot.purchaseDate, day);
    const value = terminalValue(ctx, saleDate, opts);
    if (!best || value > best.value) best = { saleDate, daysHeld: day, value };
  }
  if (!best) throw new RangeError('The horizon is before the first sale date.');
  return best;
}

export interface CashNeedOption {
  lotId: string;
  quantity: number;
  proceeds: number;
  /** Cash at the horizon given up against the lot's own best plan. */
  cost: number;
}

export interface CashNeedPlan {
  planned: { lotId: string; saleDate: IsoDate; proceeds: number }[];
  shortfall: number;
  options: CashNeedOption[];
  /** Lots left out because their table no longer prices a sale. */
  pastLastBand: { lotId: string; lastSaleDate: IsoDate }[];
}

/**
 * Cover `amount` by `needDate`: planned sales on or before the date count
 * first, then the smallest number of certificates from one lot whose early
 * sale gives up the least. Options are sorted cheapest first.
 *
 * Limits (owner to note): each option sells from a single lot and only on
 * `needDate`; coupons paid before `needDate` are not counted toward it; and
 * a quantity other than 1 or the whole lot means several one-certificate
 * transfers (see `isAllowedSaleQuantity`). Lots already past their last
 * band are left out and listed in `pastLastBand`.
 */
export function planCashNeed(
  lots: LotContext[],
  amount: number,
  needDate: IsoDate,
  opts: PlanOptions
): CashNeedPlan {
  const need = toDayNumber(needDate);
  if (need < toDayNumber(opts.from) || need > toDayNumber(opts.horizon)) {
    throw new RangeError('The need date must fall between from and horizon.');
  }
  const pastLastBand = lots
    .filter((ctx) => isPastLastBand(ctx, opts))
    .map((ctx) => ({
      lotId: ctx.lot.id,
      lastSaleDate: lastSaleDate(ctx.lot, ctx.table),
    }));
  const plans = lots
    .filter((ctx) => !isPastLastBand(ctx, opts))
    .map((ctx) => ({ ctx, best: bestSale(ctx, opts) }));
  const planned = plans
    .filter((p) => toDayNumber(p.best.saleDate) <= need)
    .map((p) => ({
      lotId: p.ctx.lot.id,
      saleDate: p.best.saleDate,
      proceeds: saleBreakdown(
        p.ctx.lot,
        p.ctx.table,
        p.ctx.coupons,
        p.best.saleDate
      ).proceeds,
    }));
  const shortfall = amount - planned.reduce((s, p) => s + p.proceeds, 0);
  const options: CashNeedOption[] = [];
  if (shortfall > 0) {
    for (const { ctx, best } of plans) {
      if (toDayNumber(best.saleDate) <= need) continue;
      // best.saleDate > needDate, so needDate is within the last band.
      if (daysBetween(ctx.lot.purchaseDate, needDate) < 0) continue;
      const perCertificate = best.value / ctx.lot.quantity;
      for (let q = 1; q <= ctx.lot.quantity; q++) {
        const sale = saleBreakdown(
          ctx.lot,
          ctx.table,
          ctx.coupons,
          needDate,
          q
        );
        if (sale.proceeds < shortfall) continue;
        options.push({
          lotId: ctx.lot.id,
          quantity: q,
          proceeds: sale.proceeds,
          cost: q * perCertificate - terminalValue(ctx, needDate, opts, q),
        });
        break;
      }
    }
  }
  options.sort((a, b) => a.cost - b.cost);
  return {
    planned,
    shortfall: Math.max(0, shortfall),
    options,
    pastLastBand,
  };
}

export interface RolloverComparison {
  keep: BestSale;
  roll: BestSale;
  /** Cash added to buy back the same number of certificates. */
  topUp: number;
  /** Roll value minus the top-up's lost growth, minus keep. */
  gain: number;
}

/**
 * Sell a lot on `opts.from` and buy the same number of certificates on the
 * current table (`fresh`, pinned by the caller with its own tier and
 * coupons). Coupons already paid lower the proceeds, so the gap is topped up
 * from cash that would otherwise earn the alternative rate.
 */
export function compareRollover(
  ctx: LotContext,
  fresh: LotContext,
  opts: PlanOptions
): RolloverComparison {
  if (
    fresh.lot.quantity !== ctx.lot.quantity ||
    fresh.lot.faceValue !== ctx.lot.faceValue ||
    fresh.lot.purchaseDate !== opts.from
  ) {
    throw new RangeError(
      'The fresh lot must buy the same certificates on the sale date.'
    );
  }
  const keep = bestSale(ctx, opts);
  const cash = saleBreakdown(
    ctx.lot,
    ctx.table,
    ctx.coupons,
    opts.from
  ).proceeds;
  const topUp = ctx.lot.quantity * ctx.lot.faceValue - cash;
  const roll = bestSale(fresh, opts);
  const rollNet =
    roll.value -
    growAtRate(topUp, opts.alternativeRate, opts.from, opts.horizon);
  return {
    keep,
    roll: { ...roll, value: rollNet },
    topUp,
    gain: rollNet - keep.value,
  };
}
