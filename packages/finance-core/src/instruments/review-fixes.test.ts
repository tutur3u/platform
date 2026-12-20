import { describe, expect, it } from 'vitest';
import {
  bestSale,
  growAtRate,
  planCashNeed,
  terminalValue,
  type PlanOptions,
} from './optimiser';
import { tierAtPurchase, validateRateTable } from './rate-table';
import {
  ALT_RATE,
  ctx,
  FACE,
  HORIZON,
  LOTS,
  makeLot,
  PUBLIC_TABLE_V3,
  SYNTHETIC_TABLE_V2,
  TODAY,
} from './test-fixtures';
import type { InstrumentLot, RateTable } from './types';
import { rateChanges, saleBreakdown } from './valuation';

const opts: PlanOptions = {
  from: TODAY,
  horizon: HORIZON,
  alternativeRate: ALT_RATE,
};
const lot = (id: string) => {
  const l = LOTS.find((x) => x.id === id);
  if (!l) throw new Error(id);
  return l;
};

describe('review fixes (cross-family review of 00f4864d)', () => {
  const one = (purchaseDate = '2026-01-01') =>
    makeLot('R', 1, purchaseDate, 'v3');
  const two = makeLot('R2', 2, '2026-01-01', 'v3');

  it('H1: validates every coupon, not only the total', () => {
    const halves = [
      { payDate: '2026-01-10', amountPerCertificate: 0.5 },
      { payDate: '2026-01-20', amountPerCertificate: 0.5 },
    ];
    expect(() =>
      saleBreakdown(two, PUBLIC_TABLE_V3, halves, '2026-02-01')
    ).toThrow(/coupon/i);
    const negatives = [
      { payDate: '2026-01-10', amountPerCertificate: -100 },
      { payDate: '2026-01-20', amountPerCertificate: -100 },
    ];
    expect(() =>
      saleBreakdown(two, PUBLIC_TABLE_V3, negatives, '2026-02-01')
    ).toThrow(/coupon/i);
  });

  it('H2: refuses rate changes from a table the lot is not pinned to', () => {
    const l2 = lot('L2');
    expect(l2.rateTableId).toBe(SYNTHETIC_TABLE_V2.id);
    expect(() => rateChanges(l2, PUBLIC_TABLE_V3, '2026-02-01')).toThrow(
      /pinned/
    );
    expect(() =>
      rateChanges(l2, SYNTHETIC_TABLE_V2, '2026-02-01')
    ).not.toThrow();
  });

  it('M3: refuses NaN and non-integer rates and unsafe cash needs', () => {
    expect(() => growAtRate(1, Number.NaN, TODAY, HORIZON)).toThrow(RangeError);
    expect(() => growAtRate(Number.NaN, 500, TODAY, HORIZON)).toThrow(
      RangeError
    );
    const bad = { ...opts, alternativeRate: Number.NaN };
    expect(() => bestSale(ctx(lot('L1')), bad)).toThrow(RangeError);
    expect(() =>
      bestSale(ctx(lot('L1')), { ...opts, alternativeRate: 12.5 })
    ).toThrow(RangeError);
    for (const amount of [Number.NaN, -1, 1.5, 2 ** 53]) {
      expect(() => planCashNeed([], amount, TODAY, opts)).toThrow(RangeError);
    }
    expect(planCashNeed([], 0, TODAY, opts).shortfall).toBe(0);
  });

  it('M4: breaks exact ties toward the earlier day', () => {
    const flat: RateTable = {
      id: 'flat73',
      version: 1,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      bands: [{ minDays: 1, maxDays: 10 }],
      tiers: [{ minAmount: 0, maxAmount: null }],
      rates: [[73]],
    };
    const l: InstrumentLot = {
      id: 'T73',
      quantity: 1,
      faceValue: FACE,
      purchaseDate: '2026-12-10',
      rateTableId: 'flat73',
      tierIndex: 0,
    };
    const tieOpts = {
      from: '2026-12-10',
      horizon: '2026-12-11',
      alternativeRate: 73,
    };
    const c = { lot: l, table: flat, coupons: [] };
    expect(terminalValue(c, '2026-12-10', tieOpts)).toBe(
      terminalValue(c, '2026-12-11', tieOpts)
    );
    expect(bestSale(c, tieOpts).daysHeld).toBe(0);
  });

  it('M5: reports a lot bought after the horizon instead of aborting', () => {
    const later = makeLot('L9', 1, '2028-03-01', 'v3');
    const plan = planCashNeed(
      [...LOTS, later].map((l) => ctx(l)),
      400_000_000,
      '2027-01-02',
      opts
    );
    expect(plan.shortfall).toBe(94_904_932);
    expect(plan.boughtAfterHorizon).toEqual([
      { lotId: 'L9', purchaseDate: '2028-03-01' },
    ]);
    expect(plan.options.map((o) => o.lotId)).not.toContain('L9');
  });

  it('M6: computes sale amounts exactly when intermediates pass 2^53', () => {
    const big = { ...one(), quantity: 89_999_999, tierIndex: 4 };
    const sale = saleBreakdown(
      big,
      PUBLIC_TABLE_V3,
      [{ payDate: '2026-01-20', amountPerCertificate: 10_000_000 }],
      '2026-02-16'
    );
    expect(sale.daysHeld).toBe(46);
    expect(sale.rate).toBe(750);
    expect(sale.tableReturn).toBe(85_068_449_054_795);
    expect(sale.proceeds).toBe(8_185_068_359_054_795);
  });

  it('M9: converts exact growth to a number without losing a unit', () => {
    const big = { ...one(), quantity: 25_001, tierIndex: 4 };
    const c = { lot: big, table: PUBLIC_TABLE_V3, coupons: [] };
    const far = {
      from: '2031-01-05',
      horizon: '2032-08-16',
      alternativeRate: 495,
    };
    // Exact: 3,579,643,162,867 + 1,823,755 / 3,650,000, just under one half.
    const value = terminalValue(c, '2031-01-05', far);
    expect(value).toBeLessThan(3_579_643_162_867.5);
    expect(Math.round(value)).toBe(3_579_643_162_867);
    expect(Math.round(bestSale(c, far).value)).toBe(3_579_643_162_867);
    const proceeds = saleBreakdown(
      big,
      PUBLIC_TABLE_V3,
      [],
      '2031-01-05'
    ).proceeds;
    expect(
      Math.round(growAtRate(proceeds, 495, '2031-01-05', '2032-08-16'))
    ).toBe(3_579_643_162_867);
  });

  it('M10: zero growth returns the proceeds as a whole number', () => {
    const l = makeLot('Z', 501, '2026-01-01', 'v3');
    const c = { lot: l, table: PUBLIC_TABLE_V3, coupons: [] };
    const flat = {
      from: '2026-01-01',
      horizon: '2026-03-01',
      alternativeRate: 0,
    };
    const proceeds = saleBreakdown(
      l,
      PUBLIC_TABLE_V3,
      [],
      '2026-01-03'
    ).proceeds;
    expect(proceeds).toBeGreaterThan(2 ** 53 / 3_650_000);
    expect(terminalValue(c, '2026-01-03', flat)).toBe(proceeds);
    expect(growAtRate(proceeds, 0, '2026-01-03', '2026-03-01')).toBe(proceeds);
  });

  it('L7: validates face value and quantity separately for the tier', () => {
    expect(() => tierAtPurchase(PUBLIC_TABLE_V3, FACE, 1.5)).toThrow(
      RangeError
    );
    expect(() => tierAtPurchase(PUBLIC_TABLE_V3, 1.5, 2)).toThrow(RangeError);
    expect(() => tierAtPurchase(PUBLIC_TABLE_V3, FACE, 0)).toThrow(RangeError);
    expect(tierAtPurchase(PUBLIC_TABLE_V3, FACE, 1)).toBe(0);
  });

  it('L8: accepts a rate of exactly 50% and rejects one above it', () => {
    const at = (rate: number): RateTable => ({
      ...PUBLIC_TABLE_V3,
      rates: PUBLIC_TABLE_V3.rates.map((row, b) =>
        b === 0 ? row.map((r, t) => (t === 0 ? rate : r)) : row
      ),
    });
    const issues = (t: RateTable) =>
      validateRateTable(t).issues.map((i) => i.code);
    expect(issues(at(5_000))).not.toContain('cell_range');
    expect(issues(at(5_001))).toContain('cell_range');
  });
});
