import { addDays, daysBetween, toDayNumber } from './dates';
import { lastBandDay, MAX_RATE } from './rate-table';
import { createSaleScan, saleDayRange } from './sale-scan';
import {
  couponAmount,
  couponsReceived,
  lastSaleDate,
  saleBreakdown,
} from './valuation';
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

/** Rates are whole hundredths of a percent a year, 0 to 50%. */
function assertRate(rate: number): void {
  if (!Number.isSafeInteger(rate) || rate < 0 || rate > MAX_RATE) {
    throw new RangeError(
      `The alternative rate must be whole hundredths of a percent, 0..${MAX_RATE}.`
    );
  }
}

function assertPlanOptions(opts: PlanOptions): void {
  assertRate(opts.alternativeRate);
  toDayNumber(opts.from);
  toDayNumber(opts.horizon);
}

/** Denominator of exact growth: 10,000 (rate scale) times 365 (ACT/365). */
const GROWTH_SCALE = 3_650_000;

/**
 * `amount` grown at `rate` from `from` to `to`, times GROWTH_SCALE, exactly.
 * The optimiser compares these, so equal values tie exactly.
 */
function grownScaled(
  amount: number,
  rate: number,
  from: IsoDate,
  to: IsoDate
): bigint {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError('Amounts must be safe integers.');
  }
  return growthScaled(amount, rate, daysBetween(from, to));
}

function growthScaled(amount: number, rate: number, days: number): bigint {
  return BigInt(amount) * BigInt(GROWTH_SCALE + rate * Math.max(0, days));
}

/**
 * A GROWTH_SCALE-scaled value as a number. The whole part and the fraction
 * are converted separately: converting the scaled value first loses precision
 * past 2^53 and can round the result to the wrong unit.
 */
function fromScaled(scaled: bigint): number {
  const scale = BigInt(GROWTH_SCALE);
  return Number(scaled / scale) + Number(scaled % scale) / GROWTH_SCALE;
}

/**
 * Simple growth at `rate` (hundredths of a percent a year), ACT/365. Exact
 * for whole amounts; fractional amounts use floating point.
 */
export function growAtRate(
  amount: number,
  rate: number,
  from: IsoDate,
  to: IsoDate
): number {
  return growForDays(amount, rate, daysBetween(from, to));
}

/** `growAtRate` over a number of days (none when negative). */
export function growForDays(
  amount: number,
  rate: number,
  days: number
): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError('The amount must be a finite number.');
  }
  assertRate(rate);
  if (rate === 0 || days <= 0) return amount;
  const scaled = amount * (GROWTH_SCALE + rate * days);
  if (!Number.isSafeInteger(amount)) return scaled / GROWTH_SCALE;
  if (!Number.isSafeInteger(scaled)) {
    return fromScaled(growthScaled(amount, rate, days));
  }
  const fraction = scaled % GROWTH_SCALE;
  return (scaled - fraction) / GROWTH_SCALE + fraction / GROWTH_SCALE;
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
  return fromScaled(terminalValueScaled(ctx, saleDate, opts, quantity));
}

/** `terminalValue` times GROWTH_SCALE, exact. */
function terminalValueScaled(
  ctx: LotContext,
  saleDate: IsoDate,
  opts: PlanOptions,
  quantity: number = ctx.lot.quantity
): bigint {
  assertPlanOptions(opts);
  const sale = saleBreakdown(
    ctx.lot,
    ctx.table,
    ctx.coupons,
    saleDate,
    quantity
  );
  let value = grownScaled(
    sale.proceeds,
    opts.alternativeRate,
    saleDate,
    opts.horizon
  );
  const from = toDayNumber(opts.from);
  for (const c of couponsReceived(ctx.lot, ctx.coupons, saleDate)) {
    if (toDayNumber(c.payDate) > from) {
      value += grownScaled(
        couponAmount(c, ctx.lot, quantity),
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
  const { firstDay: lo, lastDay: hi } = saleDayRange(ctx, opts);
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
  assertPlanOptions(opts);
  if (isPastLastBand(ctx, opts)) {
    throw new RangeError(
      `Lot ${ctx.lot.id} is past its last band (sell-by ${lastSaleDate(ctx.lot, ctx.table)}).`
    );
  }
  const scan = createSaleScan(ctx, opts);
  const fromDay = toDayNumber(opts.from);
  const horizonHeld = toDayNumber(opts.horizon) - scan.buyDay;
  const coupons = scan.coupons
    .filter((c) => c.payDay > fromDay)
    .sort((a, b) => a.payDay - b.payDay);
  let nextCoupon = 0;
  let couponsScaled = 0n;
  let best: { daysHeld: number; scaled: bigint } | undefined;
  for (let day = scan.firstDay; day <= scan.lastDay; day++) {
    const proceeds = scan.proceedsAt(day);
    for (
      let c = coupons[nextCoupon];
      c && c.payDay <= scan.buyDay + day;
      c = coupons[++nextCoupon]
    ) {
      const amount = c.amount;
      if (!Number.isSafeInteger(amount)) {
        throw new RangeError('Amounts must be safe integers.');
      }
      couponsScaled += growthScaled(
        amount,
        opts.alternativeRate,
        horizonHeld + scan.buyDay - c.payDay
      );
    }
    const scaled =
      growthScaled(proceeds, opts.alternativeRate, horizonHeld - day) +
      couponsScaled;
    // Strictly greater: an exact tie keeps the earlier day.
    if (!best || scaled > best.scaled) best = { daysHeld: day, scaled };
  }
  if (!best) throw new RangeError('The horizon is before the first sale date.');
  return {
    saleDate: addDays(ctx.lot.purchaseDate, best.daysHeld),
    daysHeld: best.daysHeld,
    value: fromScaled(best.scaled),
  };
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
  /** Lots left out because they are bought after the horizon. */
  boughtAfterHorizon: { lotId: string; purchaseDate: IsoDate }[];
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
  assertPlanOptions(opts);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('The cash need must be a non-negative safe integer.');
  }
  const need = toDayNumber(needDate);
  if (need < toDayNumber(opts.from) || need > toDayNumber(opts.horizon)) {
    throw new RangeError('The need date must fall between from and horizon.');
  }
  const horizon = toDayNumber(opts.horizon);
  const afterHorizon = (ctx: LotContext) =>
    toDayNumber(ctx.lot.purchaseDate) > horizon;
  const boughtAfterHorizon = lots.filter(afterHorizon).map((ctx) => ({
    lotId: ctx.lot.id,
    purchaseDate: ctx.lot.purchaseDate,
  }));
  lots = lots.filter((ctx) => !afterHorizon(ctx));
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
      // Rounding is per certificate, so proceeds scale with the quantity.
      const one = saleBreakdown(ctx.lot, ctx.table, ctx.coupons, needDate, 1);
      if (one.proceeds <= 0) continue;
      const q = Number(
        (BigInt(shortfall) + BigInt(one.proceeds) - 1n) / BigInt(one.proceeds)
      );
      if (q > ctx.lot.quantity) continue;
      // Selling all of them also deducts what the coupons left over.
      const { proceeds } = saleBreakdown(
        ctx.lot,
        ctx.table,
        ctx.coupons,
        needDate,
        q
      );
      if (proceeds < shortfall) continue;
      options.push({
        lotId: ctx.lot.id,
        quantity: q,
        proceeds,
        cost: q * perCertificate - terminalValue(ctx, needDate, opts, q),
      });
    }
  }
  options.sort((a, b) => a.cost - b.cost);
  return {
    planned,
    shortfall: Math.max(0, shortfall),
    options,
    pastLastBand,
    boughtAfterHorizon,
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
 * from cash that would otherwise earn the alternative rate. The new ones are
 * bought at face value: nobody knows a later price yet.
 */
export function compareRollover(
  ctx: LotContext,
  fresh: LotContext,
  opts: PlanOptions
): RolloverComparison {
  if (
    fresh.lot.quantity !== ctx.lot.quantity ||
    fresh.lot.faceValue !== ctx.lot.faceValue ||
    fresh.lot.pricePerCertificate !== undefined ||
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
