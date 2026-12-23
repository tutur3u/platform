import {
  addDays,
  type CouponPayment,
  type InstrumentLot,
  type IsoDate,
  lastBandDay,
  type LotContext,
  type RateTable,
  saleBreakdown,
} from '@tuturuuu/finance-core/instruments';

export interface DbRateTableRow {
  id: string;
  product_id: string;
  version: number;
  effective_from: string;
  effective_to: string | null;
  status: string;
  is_redacted?: boolean;
  bands: Array<{ band_index: number; min_days: number; max_days: number }>;
  tiers: Array<{
    tier_index: number;
    min_amount: number;
    max_amount: number | null;
  }>;
  cells: Array<{
    band_index: number;
    tier_index: number;
    annual_rate: number | string;
  }>;
}

export interface DbSeriesRow {
  id: string;
  product_id: string;
  series_code: string;
  coupon_dates: Array<{
    pay_date: string;
    amount_per_certificate: number | null;
  }>;
}

export interface DbCouponRow {
  id: string;
  pay_date: string;
  amount_per_certificate: number | null;
  /** What the bank paid for all certificates held at the time. */
  amount?: number | null;
  quantity_held?: number | null;
  status: string;
}

/** What a coupon total leaves over after the share of every certificate. */
function couponRemainder(c: DbCouponRow): number {
  if (c.amount == null || c.quantity_held == null) return 0;
  return (
    Number(c.amount) -
    Number(c.amount_per_certificate) * Number(c.quantity_held)
  );
}

export interface DbLotRow {
  id: string;
  product_id: string;
  series_id: string | null;
  rate_table_id: string | null;
  tier_index: number | null;
  quantity: number | null;
  face_value: number | null;
  /** Absent before the price can be stored, null when bought at face value. */
  price_per_certificate?: number | null;
  purchase_date: string;
  underlying_series: string | null;
  /** The lots bought together. Absent before the database knows it. */
  purchase_id?: string | null;
  line_label?: string | null;
  /** Some lines of the purchase are not in this answer at all. */
  purchase_has_hidden_lines?: boolean;
  is_confidential: boolean;
  is_redacted: boolean;
  status: string;
  coupons: DbCouponRow[];
}

export interface DbPortfolioPayload {
  products: Array<{
    id: string;
    product_name: string;
    issuer_name: string;
    currency?: string;
    face_value: number;
  }>;
  series: DbSeriesRow[];
  rate_tables: DbRateTableRow[];
  lots: DbLotRow[];
  can_view_confidential: boolean;
  has_hidden_confidential_lots: boolean;
}

/**
 * The currencies the visible lots are held in. Amounts in different currencies
 * have no common sum, so nothing may be added up while `hasMixed` is true.
 */
export function portfolioCurrencies(
  products: DbPortfolioPayload['products'] | null,
  lots: DbLotRow[]
) {
  const byProduct = new Map(
    (products ?? []).map((p) => [p.id, p.currency?.trim().toUpperCase()])
  );
  const byLot = new Map<string, string | null>();
  for (const lot of lots) {
    if (!lot.is_redacted) {
      byLot.set(lot.id, byProduct.get(lot.product_id) || null);
    }
  }
  const used = new Set(byLot.values());
  return {
    /** The one currency of every visible lot, or null. */
    currency: used.size === 1 ? ([...used][0] ?? null) : null,
    hasMixed: used.size > 1,
    of: (lotId: string) => byLot.get(lotId) ?? null,
    /** The rows with each visible lot's own currency. */
    label: <T extends object>(rows: T[]) =>
      rows.map((row) => ({
        ...row,
        currency: byLot.get((row as { lotId?: string }).lotId ?? '') ?? null,
      })),
  };
}

export function toS1RateTable(row: DbRateTableRow): RateTable {
  const bands = [...row.bands]
    .sort((a, b) => a.band_index - b.band_index)
    .map((b) => ({ minDays: Number(b.min_days), maxDays: Number(b.max_days) }));
  const tiers = [...row.tiers]
    .sort((a, b) => a.tier_index - b.tier_index)
    .map((t) => ({
      minAmount: Number(t.min_amount),
      maxAmount: t.max_amount === null ? null : Number(t.max_amount),
    }));
  const rates: number[][] = bands.map(() => tiers.map(() => 0));
  for (const c of row.cells) {
    const r = rates[c.band_index];
    if (r && c.tier_index >= 0 && c.tier_index < tiers.length) {
      r[c.tier_index] = Math.round(Number(c.annual_rate) * 100);
    }
  }
  return {
    id: row.id,
    version: row.version,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    bands,
    tiers,
    rates,
  };
}

/**
 * The product's table on `date`. A version entered ahead of time is already
 * active, and closes the one before it, so the status alone does not say which
 * of them applies on a given day.
 */
export function productTableOn(
  rows: DbRateTableRow[],
  tablesById: Map<string, RateTable>,
  productId: string,
  date: IsoDate
): RateTable | null {
  const row = rows.find(
    (t) =>
      t.product_id === productId &&
      (t.status === 'active' || t.status === 'superseded') &&
      t.effective_from <= date &&
      (t.effective_to === null || date <= t.effective_to)
  );
  return (row && tablesById.get(row.id)) ?? null;
}

export function buildLotCoupons(
  lot: DbLotRow,
  seriesById: Map<string, DbSeriesRow>,
  asOf: IsoDate,
  includeProjectedFuture: boolean
): CouponPayment[] {
  const out: CouponPayment[] = [];
  const receivedDates = new Set<string>();
  for (const c of lot.coupons ?? []) {
    if (c.status === 'received' && c.amount_per_certificate !== null) {
      const remainder = couponRemainder(c);
      out.push({
        payDate: c.pay_date,
        amountPerCertificate: Number(c.amount_per_certificate),
        ...(remainder === 0 ? {} : { remainder }),
      });
      receivedDates.add(c.pay_date);
    }
  }
  if (includeProjectedFuture && lot.series_id) {
    const series = seriesById.get(lot.series_id);
    if (series) {
      for (const sched of series.coupon_dates ?? []) {
        if (
          sched.pay_date > asOf &&
          sched.amount_per_certificate !== null &&
          !receivedDates.has(sched.pay_date)
        ) {
          out.push({
            payDate: sched.pay_date,
            amountPerCertificate: Number(sched.amount_per_certificate),
          });
        }
      }
    }
  }
  return out;
}

export function toLotContext(
  lot: DbLotRow,
  tablesById: Map<string, RateTable>,
  seriesById: Map<string, DbSeriesRow>,
  asOf: IsoDate,
  includeProjectedFuture: boolean
): LotContext | null {
  if (
    lot.is_redacted ||
    lot.quantity === null ||
    lot.face_value === null ||
    lot.tier_index === null ||
    lot.rate_table_id === null
  ) {
    return null;
  }
  const table = tablesById.get(lot.rate_table_id);
  if (!table) return null;
  const s1Lot: InstrumentLot = {
    id: lot.id,
    quantity: Number(lot.quantity),
    faceValue: Number(lot.face_value),
    ...(lot.price_per_certificate == null
      ? {}
      : { pricePerCertificate: Number(lot.price_per_certificate) }),
    purchaseDate: lot.purchase_date,
    rateTableId: lot.rate_table_id,
    tierIndex: Number(lot.tier_index),
  };
  return {
    lot: s1Lot,
    table,
    coupons: buildLotCoupons(lot, seriesById, asOf, includeProjectedFuture),
  };
}

/**
 * The same lot with only `quantity` certificates for sale. What coupon totals
 * left over stays with the certificates that are kept.
 */
export function withQuantity(ctx: LotContext, quantity: number): LotContext {
  if (quantity === ctx.lot.quantity) return ctx;
  return {
    ...ctx,
    lot: { ...ctx.lot, quantity },
    coupons: ctx.coupons.map(({ amountPerCertificate, payDate }) => ({
      amountPerCertificate,
      payDate,
    })),
  };
}

export interface PayoffCurvePoint {
  day: number;
  date: IsoDate;
  rate: number;
  tableReturn: number;
  proceeds: number;
}

/** Days between two points of a payoff curve. */
const CURVE_STEP_DAYS = 15;

/**
 * Most work one payoff curve may take. A unit is one coupon or band looked at
 * for one point; a lot with 3 bands over 5 years and 10 coupons takes about
 * 2,000.
 */
export const MAX_PAYOFF_CURVE_WORK = 250_000;

/** Upper estimate of the work for a payoff curve, without building it. */
export function estimatePayoffCurveWork(ctx: LotContext): number {
  const bands = ctx.table.bands.length;
  const coupons = ctx.coupons.length;
  const points =
    lastBandDay(ctx.table) / CURVE_STEP_DAYS + 2 * (bands + coupons + 1);
  return points * (bands + coupons + 1);
}

export function buildPayoffCurve(ctx: LotContext): PayoffCurvePoint[] {
  const maxDay = lastBandDay(ctx.table);
  const sampleDays = new Set<number>([1, maxDay]);
  for (const b of ctx.table.bands) {
    sampleDays.add(b.minDays);
    sampleDays.add(b.maxDays);
  }
  for (let d = CURVE_STEP_DAYS; d <= maxDay; d += CURVE_STEP_DAYS) {
    sampleDays.add(d);
  }
  for (const c of ctx.coupons) {
    const d = Math.round(
      (Date.parse(c.payDate) - Date.parse(ctx.lot.purchaseDate)) / 86_400_000
    );
    if (d >= 1 && d <= maxDay) {
      if (d > 1) sampleDays.add(d - 1);
      sampleDays.add(d);
    }
  }
  return [...sampleDays]
    .filter((d) => d >= 1 && d <= maxDay)
    .sort((a, b) => a - b)
    .map((day) => {
      const date = addDays(ctx.lot.purchaseDate, day);
      const b = saleBreakdown(ctx.lot, ctx.table, ctx.coupons, date);
      return {
        day,
        date,
        rate: b.rate,
        tableReturn: b.tableReturn,
        proceeds: b.proceeds,
      };
    });
}
