/**
 * Test fixtures. `PUBLIC_TABLE_V3` mirrors the public rate table in force on
 * 19 Dec 2026 (rates as published; the effective dates here are synthetic).
 * Table v2, every lot and every coupon are SYNTHETIC; no real holdings.
 */
import { projectCouponDates, couponForPeriod } from './valuation';
import { tierAtPurchase } from './rate-table';
import { addMonths } from './dates';
import type { CouponPayment, InstrumentLot, RateTable } from './types';
import type { LotContext } from './optimiser';

export const FACE = 100_000_000;

export const BANDS: [number, number][] = [
  [1, 6],
  [7, 13],
  [14, 20],
  [21, 29],
  [30, 59],
  [60, 89],
  [90, 119],
  [120, 149],
  [150, 183],
  [184, 209],
  [210, 239],
  [240, 269],
  [270, 299],
  [300, 329],
  [330, 359],
  [360, 389],
  [390, 449],
  [450, 539],
  [540, 719],
  [720, 1830],
];

export const TIERS: [number, number | null][] = [
  [0, 100_000_000],
  [100_000_001, 1_000_000_000],
  [1_000_000_001, 3_000_000_000],
  [3_000_000_001, 10_000_000_000],
  [10_000_000_001, null],
];

/** Public table, % a year, one row per tier (as published). */
const PUBLIC_BY_TIER: number[][] = [
  [
    1.5, 1.5, 2.0, 2.5, 6.8, 6.9, 7.6, 7.7, 7.7, 8.5, 8.5, 8.5, 8.5, 8.5, 8.5,
    8.5, 7.5, 7.0, 7.0, 6.5,
  ],
  [
    1.5, 1.5, 2.0, 2.5, 7.2, 7.3, 8.2, 8.3, 8.3, 9.1, 9.1, 9.1, 9.1, 9.1, 9.1,
    9.1, 8.0, 7.5, 7.0, 6.5,
  ],
  [
    1.5, 1.5, 2.0, 2.5, 7.3, 7.4, 8.2, 8.3, 8.3, 9.2, 9.2, 9.2, 9.2, 9.2, 9.2,
    9.2, 8.0, 7.5, 7.0, 6.5,
  ],
  [
    1.5, 1.5, 2.0, 2.5, 7.4, 7.5, 8.3, 8.5, 8.5, 9.3, 9.3, 9.3, 9.3, 9.3, 9.3,
    9.3, 8.5, 8.0, 7.0, 6.5,
  ],
  [
    1.5, 1.5, 2.0, 2.5, 7.5, 7.6, 8.4, 8.6, 8.6, 9.4, 9.4, 9.4, 9.4, 9.4, 9.4,
    9.4, 8.5, 8.0, 7.0, 6.5,
  ],
];

const pctToRate = (p: number) => Math.round(p * 100);

/** `rates[band][tier]` in hundredths of a percent. */
function toRates(byTier: number[][]): number[][] {
  return BANDS.map((_, b) => byTier.map((row) => pctToRate(row[b] as number)));
}

function table(
  id: string,
  version: number,
  from: string,
  to: string | null,
  byTier: number[][]
): RateTable {
  return {
    id,
    version,
    effectiveFrom: from,
    effectiveTo: to,
    bands: BANDS.map(([minDays, maxDays]) => ({ minDays, maxDays })),
    tiers: TIERS.map(([minAmount, maxAmount]) => ({ minAmount, maxAmount })),
    rates: toRates(byTier),
  };
}

export const PUBLIC_TABLE_V3 = table(
  'v3',
  3,
  '2025-11-01',
  null,
  PUBLIC_BY_TIER
);

/**
 * Synthetic older table built from the owner's hint for 100M-1B (9.0 at
 * 184-209, 8.7 at 210-299, 8.5 at 300-449); other tiers shift by the same
 * amount. Matches `model.py` exactly.
 */
const HINT: Record<number, number> = {
  9: 9.0,
  10: 8.7,
  11: 8.7,
  12: 8.7,
  13: 8.5,
  14: 8.5,
  15: 8.5,
  16: 8.5,
};
const V2_BY_TIER = PUBLIC_BY_TIER.map((row) =>
  row.map((v, b) => {
    const hint = HINT[b];
    const ref = PUBLIC_BY_TIER[1]?.[b];
    return hint === undefined || ref === undefined
      ? v
      : Math.round((v + hint - ref) * 100) / 100;
  })
);
export const SYNTHETIC_TABLE_V2 = table(
  'v2',
  2,
  '2025-01-01',
  '2025-10-31',
  V2_BY_TIER
);

export const TABLES: Record<string, RateTable> = {
  v2: SYNTHETIC_TABLE_V2,
  v3: PUBLIC_TABLE_V3,
};

/** Synthetic coupons: 10 Mar and 10 Sep, 8.0% a year over actual days. */
export const COUPON_ANCHOR = '2025-03-10';
export const COUPON_RATE = 800;

export function syntheticCoupons(
  after: string,
  until: string
): CouponPayment[] {
  return projectCouponDates(COUPON_ANCHOR, 6, after, until).map((payDate) => ({
    payDate,
    amountPerCertificate: couponForPeriod(
      FACE,
      COUPON_RATE,
      addMonths(payDate, -6),
      payDate
    ),
  }));
}

export function makeLot(
  id: string,
  quantity: number,
  purchaseDate: string,
  tableId: string
): InstrumentLot {
  const t = TABLES[tableId];
  if (!t) throw new Error(tableId);
  return {
    id,
    quantity,
    faceValue: FACE,
    purchaseDate,
    rateTableId: tableId,
    tierIndex: tierAtPurchase(t, FACE, quantity),
  };
}

export function ctx(lot: InstrumentLot, until = '2032-12-31'): LotContext {
  const t = TABLES[lot.rateTableId];
  if (!t) throw new Error(lot.rateTableId);
  return { lot, table: t, coupons: syntheticCoupons('2000-01-01', until) };
}

export const TODAY = '2026-12-19';
export const HORIZON = '2027-12-31';
export const ALT_RATE = 500;

export const LOTS = [
  makeLot('L1', 3, '2025-12-01', 'v3'),
  makeLot('L2', 1, '2025-08-15', 'v2'),
  makeLot('L3', 5, '2026-11-20', 'v3'),
  makeLot('L4', 12, '2026-06-01', 'v3'),
];
