import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysBetween, toDayNumber } from './dates';
import {
  bestSale,
  candidateDays,
  compareRollover,
  growAtRate,
  planCashNeed,
  terminalValue,
  type PlanOptions,
} from './optimiser';
import {
  findTierIndex,
  rateFor,
  tableInForce,
  tierAtPurchase,
  validateRateTable,
} from './rate-table';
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
import {
  certificateReturn,
  couponsReceived,
  isAllowedSaleQuantity,
  lastSaleDate,
  projectCouponDates,
  rateChanges,
  saleBreakdown,
} from './valuation';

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

/** Exact reference: round half up of face * rate * days / (10000 * 365). */
const exactReturn = (face: number, rate: number, days: number) => {
  const n = BigInt(face) * BigInt(rate) * BigInt(days);
  const d = 3_650_000n;
  return Number((2n * n + d) / (2n * d));
};

describe('dates', () => {
  it('counts calendar days and rejects invalid dates', () => {
    expect(daysBetween('2025-12-01', '2026-12-19')).toBe(383);
    expect(addDays('2025-12-01', 389)).toBe('2026-12-25');
    expect(() => toDayNumber('2026-02-30')).toThrow(RangeError);
    expect(() => toDayNumber('19/12/2026')).toThrow(RangeError);
  });

  it('adds months from the anchor with month-end clamping', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-10', -6)).toBe('2025-09-10');
    expect(
      projectCouponDates('2026-01-31', 1, '2026-01-31', '2026-04-30')
    ).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
  });
});

describe('rate tables', () => {
  it('accepts the public table and warns where the rate falls', () => {
    const { issues, warnings } = validateRateTable(PUBLIC_TABLE_V3);
    expect(issues).toEqual([]);
    const falls = [
      ...new Set(
        warnings.map((w) => PUBLIC_TABLE_V3.bands[w.bandIndex]?.minDays)
      ),
    ];
    expect(falls).toEqual([390, 450, 540, 720]);
  });

  it('rejects gaps, open middle tiers and out-of-range cells', () => {
    const broken: RateTable = {
      ...PUBLIC_TABLE_V3,
      bands: PUBLIC_TABLE_V3.bands.map((b, i) =>
        i === 3 ? { minDays: 22, maxDays: 29 } : b
      ),
      tiers: PUBLIC_TABLE_V3.tiers.map((t, i) =>
        i === 1 ? { ...t, maxAmount: null } : t
      ),
      rates: PUBLIC_TABLE_V3.rates.map((r, i) =>
        i === 0 ? [-1, ...r.slice(1)] : r
      ),
    };
    const codes = validateRateTable(broken).issues.map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining(['band_gap', 'tier_open_end', 'cell_range'])
    );
  });

  it('puts exactly 100M in the lowest tier (inclusive bounds)', () => {
    expect(findTierIndex(PUBLIC_TABLE_V3, 100_000_000)).toBe(0);
    expect(findTierIndex(PUBLIC_TABLE_V3, 100_000_001)).toBe(1);
    expect(findTierIndex(PUBLIC_TABLE_V3, 1_000_000_000)).toBe(1);
    expect(findTierIndex(PUBLIC_TABLE_V3, 1_000_000_001)).toBe(2);
    expect(findTierIndex(PUBLIC_TABLE_V3, 10_000_000_000)).toBe(3);
    expect(findTierIndex(PUBLIC_TABLE_V3, 10_000_000_001)).toBe(4);
  });

  it('picks the version in force on a date and refuses overlaps', () => {
    const tables = [SYNTHETIC_TABLE_V2, PUBLIC_TABLE_V3];
    expect(tableInForce(tables, '2025-10-31')?.id).toBe('v2');
    expect(tableInForce(tables, '2025-11-01')?.id).toBe('v3');
    expect(tableInForce(tables, '2024-12-31')).toBeUndefined();
    expect(() =>
      tableInForce([...tables, { ...PUBLIC_TABLE_V3, id: 'x' }], '2026-01-01')
    ).toThrow();
  });

  it('keeps each version separate (older table differs)', () => {
    expect(rateFor(SYNTHETIC_TABLE_V2, 1, 200)).toBe(900);
    expect(rateFor(PUBLIC_TABLE_V3, 1, 200)).toBe(910);
  });
});

describe('valuation', () => {
  it('matches a known value: 100M at 9.1% for 184 days', () => {
    expect(certificateReturn(FACE, 910, 184)).toBe(4_587_397);
  });

  it('rounds per certificate, exactly, for every day and tier', () => {
    for (let tier = 0; tier < 5; tier++) {
      for (let d = 1; d <= 1830; d++) {
        const r = rateFor(PUBLIC_TABLE_V3, tier, d);
        expect(certificateReturn(FACE, r, d)).toBe(exactReturn(FACE, r, d));
      }
    }
  });

  it('differs from lot-level rounding on some days (so the rule matters)', () => {
    const l = makeLot('T', 3, '2026-01-01', 'v3');
    const differs = Array.from({ length: 800 }, (_, i) => i + 1).filter((d) => {
      const sale = saleBreakdown(
        l,
        PUBLIC_TABLE_V3,
        [],
        addDays(l.purchaseDate, d)
      );
      return sale.tableReturn !== exactReturn(3 * FACE, sale.rate, d);
    });
    expect(differs.length).toBeGreaterThan(0);
  });

  it('applies the sale-day band rate to every day held', () => {
    const one = makeLot('T', 1, '2026-01-01', 'v3');
    const s = saleBreakdown(
      one,
      PUBLIC_TABLE_V3,
      [],
      addDays(one.purchaseDate, 30)
    );
    expect(s.rate).toBe(680);
    expect(s.tableReturn).toBe(exactReturn(FACE, 680, 30));
  });

  it('cuts the whole holding when a band rate falls', () => {
    const l = makeLot('T', 3, '2025-01-01', 'v3');
    expect(certificateReturn(FACE, rateFor(PUBLIC_TABLE_V3, 1, 389), 389)).toBe(
      9_698_356
    );
    expect(certificateReturn(FACE, rateFor(PUBLIC_TABLE_V3, 1, 390), 390)).toBe(
      8_547_945
    );
    const changes = rateChanges(l, PUBLIC_TABLE_V3, '2025-12-20');
    expect(changes[0]).toMatchObject({
      day: 390,
      kind: 'drop',
      rateBefore: 910,
      rateAfter: 800,
    });
  });

  it('keeps the purchase tier on a partial sale', () => {
    const big = makeLot('T', 12, '2026-01-01', 'v3');
    expect(big.tierIndex).toBe(2);
    const one = saleBreakdown(big, PUBLIC_TABLE_V3, [], '2026-08-01', 1);
    expect(one.rate).toBe(rateFor(PUBLIC_TABLE_V3, 2, one.daysHeld));
  });

  it('gives no uplift for selling lots together: each lot keeps its own tier', () => {
    const a = makeLot('A', 5, '2026-01-01', 'v3');
    const b = makeLot('B', 7, '2026-02-01', 'v3');
    expect(a.tierIndex).toBe(1);
    expect(b.tierIndex).toBe(1);
    const t = '2026-09-01';
    const sa = saleBreakdown(a, PUBLIC_TABLE_V3, [], t);
    expect(sa.rate).toBe(rateFor(PUBLIC_TABLE_V3, 1, sa.daysHeld));
    expect(sa.rate).not.toBe(rateFor(PUBLIC_TABLE_V3, 2, sa.daysHeld));
  });

  it('refuses a lot priced on a table it is not pinned to', () => {
    expect(() => saleBreakdown(lot('L2'), PUBLIC_TABLE_V3, [], TODAY)).toThrow(
      /pinned/
    );
  });

  it('allows one certificate or the whole lot as a sale unit', () => {
    const l = lot('L4');
    expect(isAllowedSaleQuantity(l, 1)).toBe(true);
    expect(isAllowedSaleQuantity(l, 12)).toBe(true);
    expect(isAllowedSaleQuantity(l, 4)).toBe(false);
    expect(() => saleBreakdown(l, PUBLIC_TABLE_V3, [], TODAY, 13)).toThrow(
      RangeError
    );
  });
});

describe('coupon netting', () => {
  it('holds proceeds + coupons = principal + table return for every lot and day', () => {
    for (const l of LOTS) {
      const c = ctx(l);
      for (const d of [1, 30, 183, 200, 389, 390, 719, 720, 1830]) {
        const s = saleBreakdown(
          c.lot,
          c.table,
          c.coupons,
          addDays(l.purchaseDate, d)
        );
        expect(s.proceeds + s.couponsNetted).toBe(s.principal + s.tableReturn);
      }
    }
  });

  it('can pay below face value without a loss once coupons are counted', () => {
    const l = makeLot('T', 2, '2026-03-01', 'v3');
    const s = saleBreakdown(l, PUBLIC_TABLE_V3, ctx(l).coupons, '2026-03-15');
    expect(s.daysHeld).toBe(14);
    expect(s.couponsNetted).toBeGreaterThan(0);
    expect(s.proceeds).toBeLessThan(s.principal);
    expect(s.proceeds + s.couponsNetted).toBeGreaterThan(s.principal);
  });

  it('gives a buyer on the coupon date no coupon', () => {
    const l = makeLot('T', 1, '2026-03-10', 'v3');
    expect(couponsReceived(l, ctx(l).coupons, '2026-03-10')).toEqual([]);
    expect(couponsReceived(l, ctx(l).coupons, '2026-09-10')).toHaveLength(1);
  });

  it('nets coupons per certificate on a partial sale, never twice', () => {
    const l = lot('L4');
    const c = ctx(l);
    const all = saleBreakdown(l, c.table, c.coupons, TODAY);
    const one = saleBreakdown(l, c.table, c.coupons, TODAY, 1);
    const rest = saleBreakdown(
      { ...l, quantity: 11 },
      c.table,
      c.coupons,
      TODAY
    );
    expect(one.couponsNetted + rest.couponsNetted).toBe(all.couponsNetted);
    expect(one.tableReturn + rest.tableReturn).toBe(all.tableReturn);
  });
});

describe('reference figures (model.py, synthetic lots, 19 Dec 2026)', () => {
  const expected = {
    L1: {
      held: 383,
      rate: 910,
      ret: 28_646_301,
      paid: 24_000_000,
      proceeds: 304_646_301,
      change: -3_451_233,
      best: 389,
    },
    L2: {
      held: 491,
      rate: 700,
      ret: 9_416_438,
      paid: 12_032_877,
      proceeds: 97_383_561,
      change: -967_123,
      best: 719,
    },
    L3: {
      held: 29,
      rate: 250,
      ret: 993_150,
      paid: 0,
      proceeds: 500_993_150,
      change: 1_965_755,
      best: 389,
    },
    L4: {
      held: 201,
      rate: 920,
      ret: 60_795_612,
      paid: 48_394_524,
      proceeds: 1_212_401_088,
      change: -15_083_844,
      best: 389,
    },
  } as const;

  for (const [id, e] of Object.entries(expected)) {
    it(`${id} values, next rate change and best day`, () => {
      const c = ctx(lot(id));
      const s = saleBreakdown(c.lot, c.table, c.coupons, TODAY);
      expect([
        s.daysHeld,
        s.rate,
        s.tableReturn,
        s.couponsNetted,
        s.proceeds,
      ]).toEqual([e.held, e.rate, e.ret, e.paid, e.proceeds]);
      const next = rateChanges(c.lot, c.table, TODAY)[0];
      expect(next).toBeDefined();
      expect(
        (next?.tableReturnAfter ?? 0) - (next?.tableReturnBefore ?? 0)
      ).toBe(e.change);
      expect(bestSale(c, opts).daysHeld).toBe(e.best);
    });
  }

  it('plans a 400M cash need on 2 Jan 2027', () => {
    const plan = planCashNeed(
      LOTS.map((l) => ctx(l)),
      400_000_000,
      '2027-01-02',
      opts
    );
    expect(plan.planned).toEqual([
      { lotId: 'L1', saleDate: '2026-12-25', proceeds: 305_095_068 },
    ]);
    expect(plan.shortfall).toBe(94_904_932);
    expect(plan.options.map((o) => [o.lotId, o.quantity, o.proceeds])).toEqual([
      ['L2', 1, 97_652_055],
      ['L4', 1, 101_386_301],
      ['L3', 1, 100_848_219],
    ]);
    expect(Math.round(plan.options[0]?.cost ?? 0)).toBe(1_405_087);
  });

  it('values rolling the older-table lot into the current table', () => {
    const l2 = lot('L2');
    const fresh = makeLot('R', 1, TODAY, 'v3');
    const r = compareRollover(ctx(l2), ctx(fresh), opts);
    expect(r.topUp).toBe(2_616_439);
    expect(Math.round(r.gain)).toBe(2_337_632);
  });
});

describe('optimiser laws', () => {
  it('never does worse than selling today or holding to the horizon', () => {
    for (const l of LOTS) {
      const c = ctx(l);
      const best = bestSale(c, opts).value;
      expect(best).toBeGreaterThanOrEqual(terminalValue(c, TODAY, opts) - 1e-6);
      expect(best).toBeGreaterThanOrEqual(
        terminalValue(c, HORIZON, opts) - 1e-6
      );
    }
  });

  it('beats every single day in the window (candidate days are enough)', () => {
    for (const l of LOTS) {
      const c = ctx(l);
      const best = bestSale(c, opts).value;
      const span = daysBetween(TODAY, HORIZON);
      for (let i = 0; i <= span; i++) {
        expect(best).toBeGreaterThanOrEqual(
          terminalValue(c, addDays(TODAY, i), opts) - 1e-6
        );
      }
    }
  });

  it('scans every day from the start to the horizon', () => {
    const days = candidateDays(ctx(lot('L1')), opts);
    expect(days[0]).toBe(383);
    expect(days.at(-1)).toBe(daysBetween('2025-12-01', HORIZON));
    expect(days).toHaveLength(daysBetween(TODAY, HORIZON) + 1);
  });

  it('does not depend on lot order', () => {
    const a = planCashNeed(
      LOTS.map((l) => ctx(l)),
      400_000_000,
      '2027-01-02',
      opts
    );
    const b = planCashNeed(
      [...LOTS].reverse().map((l) => ctx(l)),
      400_000_000,
      '2027-01-02',
      opts
    );
    expect(b.options.map((o) => o.lotId)).toEqual(
      a.options.map((o) => o.lotId)
    );
    expect(b.shortfall).toBe(a.shortfall);
  });
});

describe('table limits and input guards', () => {
  const codes = (t: RateTable) =>
    validateRateTable(t).issues.map((i) => i.code);
  const withTiers = (
    f: (t: RateTable['tiers'][number], i: number) => unknown
  ) =>
    ({
      ...PUBLIC_TABLE_V3,
      tiers: PUBLIC_TABLE_V3.tiers.map((t, i) => f(t, i) ?? t),
    }) as RateTable;

  it('refuses to price past the last band instead of using 0', () => {
    const l = makeLot('T', 3, '2025-12-01', 'v3');
    expect(rateFor(PUBLIC_TABLE_V3, 1, 1830)).toBe(650);
    expect(() => rateFor(PUBLIC_TABLE_V3, 1, 1831)).toThrow(/day 1831/);
    expect(() =>
      saleBreakdown(l, PUBLIC_TABLE_V3, [], addDays(l.purchaseDate, 1831))
    ).toThrow(RangeError);
    expect(lastSaleDate(l, PUBLIC_TABLE_V3)).toBe(
      addDays(l.purchaseDate, 1830)
    );
  });

  it('values a sale on the purchase day at principal', () => {
    const l = makeLot('T', 3, '2026-12-19', 'v3');
    const s = saleBreakdown(l, PUBLIC_TABLE_V3, [], '2026-12-19');
    expect([s.daysHeld, s.rate, s.bandIndex, s.proceeds]).toEqual([
      0,
      0,
      -1,
      3 * FACE,
    ]);
  });

  it('caps the optimiser scan at the last band', () => {
    const far = { ...opts, horizon: '2035-01-01' };
    const c = ctx(lot('L1'));
    expect(candidateDays(c, far).at(-1)).toBe(1830);
    expect(bestSale(c, far).daysHeld).toBeLessThanOrEqual(1830);
  });

  it('reports bad effective dates as issues and never throws', () => {
    for (const bad of [
      { ...PUBLIC_TABLE_V3, effectiveFrom: '2025-13-01' },
      { ...PUBLIC_TABLE_V3, effectiveTo: '2026-02-30' },
      { ...PUBLIC_TABLE_V3, effectiveTo: '2025-10-31' },
    ]) {
      expect(() => validateRateTable(bad)).not.toThrow();
      expect(codes(bad)).toContain('effective_range');
    }
  });

  it('names every structural issue', () => {
    expect(codes({ ...PUBLIC_TABLE_V3, bands: [], rates: [] })).toContain(
      'no_bands'
    );
    expect(
      codes({
        ...PUBLIC_TABLE_V3,
        tiers: [],
        rates: PUBLIC_TABLE_V3.rates.map(() => []),
      })
    ).toContain('no_tiers');
    const overlapBands: RateTable = {
      ...PUBLIC_TABLE_V3,
      bands: PUBLIC_TABLE_V3.bands.map((b, i) =>
        i === 3 ? { minDays: 20, maxDays: 29 } : b
      ),
    };
    expect(codes(overlapBands)).toContain('band_gap');
    expect(
      codes(
        withTiers((t, i) =>
          i === 1 ? { ...t, minAmount: 50_000_000 } : undefined
        )
      )
    ).toContain('tier_gap');
    expect(
      codes(
        withTiers((t, i) => (i === 4 ? { ...t, maxAmount: 2e10 } : undefined))
      )
    ).toContain('tier_open_end');
    expect(
      codes({
        ...PUBLIC_TABLE_V3,
        rates: PUBLIC_TABLE_V3.rates.map((r, i) =>
          i === 0 ? r.slice(0, 4) : r
        ),
      })
    ).toContain('cell_missing');
    expect(
      codes({
        ...PUBLIC_TABLE_V3,
        rates: [...PUBLIC_TABLE_V3.rates, [1, 1, 1, 1, 1]],
      })
    ).toContain('cell_extra');
    expect(
      codes({
        ...PUBLIC_TABLE_V3,
        rates: PUBLIC_TABLE_V3.rates.map((r, i) => (i === 0 ? [...r, 1] : r)),
      })
    ).toContain('cell_extra');
  });

  it('pins the tier from the lot value at purchase', () => {
    expect(tierAtPurchase(PUBLIC_TABLE_V3, FACE, 1)).toBe(0);
    expect(tierAtPurchase(PUBLIC_TABLE_V3, FACE, 10)).toBe(1);
    expect(tierAtPurchase(PUBLIC_TABLE_V3, FACE, 11)).toBe(2);
    expect(() => tierAtPurchase(PUBLIC_TABLE_V3, FACE, 0)).toThrow(RangeError);
  });

  it('rounds an exact half up', () => {
    // 36,500 at 0.01% for 50 days is exactly 0.5; at 0.05% exactly 2.5.
    expect(certificateReturn(36_500, 1, 50)).toBe(1);
    expect(certificateReturn(36_500, 5, 50)).toBe(3);
    expect(certificateReturn(36_500, 1, 49)).toBe(0);
  });

  it('lists a change only while it is still ahead', () => {
    const l = makeLot('T', 3, '2025-12-01', 'v3');
    const at = (d: number) =>
      rateChanges(l, PUBLIC_TABLE_V3, addDays(l.purchaseDate, d))[0]?.day;
    expect(at(389)).toBe(390);
    expect(at(390)).toBe(450);
  });

  it('treats a coupon paid on the start day as sunk', () => {
    const c = ctx(lot('L1'));
    const coupon = c.coupons.find((x) => x.payDate === '2027-03-10');
    expect(coupon).toBeDefined();
    const sale = '2027-06-01';
    const before = terminalValue(c, sale, { ...opts, from: '2027-03-09' });
    const on = terminalValue(c, sale, { ...opts, from: '2027-03-10' });
    expect(before - on).toBeCloseTo(
      growAtRate(
        3 * (coupon?.amountPerCertificate ?? 0),
        ALT_RATE,
        '2027-03-10',
        HORIZON
      ),
      6
    );
  });

  it('breaks ties toward the earlier day', () => {
    const flat: RateTable = {
      id: 'flat',
      version: 1,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      bands: [{ minDays: 1, maxDays: 10 }],
      tiers: [{ minAmount: 0, maxAmount: null }],
      rates: [[0]],
    };
    const l: InstrumentLot = {
      id: 'F',
      quantity: 1,
      faceValue: FACE,
      purchaseDate: '2026-12-10',
      rateTableId: 'flat',
      tierIndex: 0,
    };
    const flatOpts = {
      from: '2026-12-12',
      horizon: '2026-12-31',
      alternativeRate: 0,
    };
    const c = { lot: l, table: flat, coupons: [] };
    expect(candidateDays(c, flatOpts)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(bestSale(c, flatOpts).daysHeld).toBe(2);
  });

  it('plans around a lot bought after the start day', () => {
    const late = makeLot('L5', 2, '2027-01-05', 'v3');
    expect(candidateDays(ctx(late), opts)[0]).toBe(0);
    const plan = planCashNeed(
      [...LOTS, late].map((l) => ctx(l)),
      400_000_000,
      '2027-01-02',
      opts
    );
    expect(plan.shortfall).toBe(94_904_932);
    expect(plan.options.map((o) => o.lotId)).not.toContain('L5');
  });

  it('rejects a need date outside the plan window', () => {
    const lots = LOTS.map((l) => ctx(l));
    expect(() => planCashNeed(lots, 1, '2026-12-01', opts)).toThrow(RangeError);
    expect(() => planCashNeed(lots, 1, '2028-06-01', opts)).toThrow(RangeError);
  });

  it('rolls over only into certificates of the same face value', () => {
    for (const faceValue of [50_000_000, 200_000_000]) {
      const fresh = { ...makeLot('R', 1, TODAY, 'v3'), faceValue };
      expect(() => compareRollover(ctx(lot('L2')), ctx(fresh), opts)).toThrow(
        RangeError
      );
    }
  });

  it('names a lot already past its last band and plans around it', () => {
    const old = makeLot('OLD', 1, '2020-01-01', 'v3');
    const sellBy = addDays('2020-01-01', 1830);
    expect(() => bestSale(ctx(old), opts)).toThrow(
      `Lot OLD is past its last band (sell-by ${sellBy}).`
    );
    const plan = planCashNeed(
      [...LOTS, old].map((l) => ctx(l)),
      400_000_000,
      '2027-01-02',
      opts
    );
    expect(plan.pastLastBand).toEqual([{ lotId: 'OLD', lastSaleDate: sellBy }]);
    expect(plan.shortfall).toBe(94_904_932);
    expect(plan.options.map((o) => o.lotId)).toEqual(['L2', 'L4', 'L3']);
    expect(
      planCashNeed(
        LOTS.map((l) => ctx(l)),
        1,
        TODAY,
        opts
      ).pastLastBand
    ).toEqual([]);
  });

  it('still sells a lot on its last band day, not the day after', () => {
    const last = makeLot('LAST', 1, addDays(TODAY, -1830), 'v3');
    expect(bestSale(ctx(last), opts)).toMatchObject({
      saleDate: TODAY,
      daysHeld: 1830,
    });
    const gone = makeLot('GONE', 1, addDays(TODAY, -1831), 'v3');
    expect(() => bestSale(ctx(gone), opts)).toThrow(/past its last band/);
  });

  it('refuses amounts that are not safe integers', () => {
    const huge = { ...makeLot('H', 4, '2026-01-01', 'v3'), faceValue: 2 ** 52 };
    expect(() =>
      saleBreakdown(huge, PUBLIC_TABLE_V3, [], '2026-02-01')
    ).toThrow(/safe integer/);
    const l = makeLot('T', 1, '2026-01-01', 'v3');
    expect(() =>
      saleBreakdown(
        l,
        PUBLIC_TABLE_V3,
        [{ payDate: '2026-01-10', amountPerCertificate: 0.5 }],
        '2026-02-01'
      )
    ).toThrow(/safe integer/);
  });

  it('reports too few rate rows as missing cells, not extra ones', () => {
    const short = {
      ...PUBLIC_TABLE_V3,
      rates: PUBLIC_TABLE_V3.rates.slice(0, -1),
    };
    expect(codes(short)).toContain('cell_missing');
    expect(codes(short)).not.toContain('cell_extra');
  });
});
