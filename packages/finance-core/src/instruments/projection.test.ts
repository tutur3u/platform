import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { bestSale, growAtRate } from './optimiser';
import {
  bestSaleWithReinvest,
  buildReturnVsCouponsSeries,
  doublingTimeYears,
  nextWeekday,
  prevWeekday,
  type ProjectionLotInput,
  simulateFourScenarios,
  simulateReinvestScenario,
} from './projection';
import { rateFor, tierAtPurchase } from './rate-table';
import { FACE, PUBLIC_TABLE_V3 } from './test-fixtures';
import { certificateReturn } from './valuation';

const SYNTH_TODAY = '2026-12-20';

function makeSynthLots(): ProjectionLotInput[] {
  const specs = [
    { id: 'S1', buy: '2026-06-15', qty: 12, value: 1_205_000_000 },
    { id: 'S2', buy: '2026-08-01', qty: 5, value: 502_000_000 },
    { id: 'S3', buy: '2026-10-10', qty: 1, value: 100_400_000 },
  ];
  return specs.map((s) => ({
    lot: {
      id: s.id,
      quantity: s.qty,
      faceValue: FACE,
      purchaseDate: s.buy,
      rateTableId: PUBLIC_TABLE_V3.id,
      tierIndex: tierAtPurchase(PUBLIC_TABLE_V3, s.value, 1),
    },
    table: PUBLIC_TABLE_V3,
    coupons: [],
    planSaleDate: prevWeekday(addDays(s.buy, 389)),
    initialValue: s.value,
  }));
}

describe('CCTG projection maths (PROJECTION-BRIEF)', () => {
  it('reproduces synth_standalone.py 5/10/20-year points within 1 VND in continuous mode (with 0% rate floor)', () => {
    const sim = simulateFourScenarios(makeSynthLots(), {
      today: SYNTH_TODAY,
      reinvestTable: PUBLIC_TABLE_V3,
      wholeCertificates: false,
      rollDay: 184,
      inflationBp: 400,
    });

    const pts = (scen: typeof sim.today) =>
      scen.milestones.map((m) => m.nominal);

    const expectWithin1 = (actual: number[], expected: number[]) => {
      expect(actual).toHaveLength(expected.length);
      for (let i = 0; i < expected.length; i++) {
        expect(Math.abs(actual[i]! - expected[i]!)).toBeLessThanOrEqual(1);
      }
    };

    expectWithin1(
      pts(sim.today),
      [2_933_901_409, 4_596_061_858, 11_377_460_582]
    );
    expectWithin1(
      pts(sim.minus2),
      [2_695_928_050, 3_834_560_044, 7_822_733_453]
    );
    // Deposit rates are floored at 0%: a rate cannot go negative.
    // Original synth_standalone.py added delta without a floor, producing 3,194,268,907 at
    // minus4 10y because a freshly rolled lot sits in days 1..29 (1.5% - 4.0% = -2.5%).
    // Recomputed with max(0, rate + delta), the floored reference is 3,194,431,056
    // (delta +162,149 VND). All other 11 points match the original reference within 1 VND.
    expectWithin1(
      pts(sim.minus4),
      [2_475_252_602, 3_194_431_056, 5_347_447_594]
    );
    expectWithin1(
      pts(sim.noReinvest),
      [1_983_972_320, 1_983_972_320, 1_983_972_320]
    );

    for (const m of sim.today.milestones) {
      expect(m.real).toBeLessThan(m.nominal);
      expect(m.effectiveAnnualRate).toBeGreaterThan(0.08);
      expect(m.doublingYears).not.toBeNull();
      expect(m.doublingYears!).toBeGreaterThan(7);
      expect(m.doublingYears!).toBeLessThan(9);
    }
  });

  it('keeps whole-certificate PO variant <= continuous variant at every horizon', () => {
    const lots = makeSynthLots();
    const cont = simulateFourScenarios(lots, {
      today: SYNTH_TODAY,
      reinvestTable: PUBLIC_TABLE_V3,
      wholeCertificates: false,
      alternativeRateBp: 0,
    });
    const whole = simulateFourScenarios(lots, {
      today: SYNTH_TODAY,
      reinvestTable: PUBLIC_TABLE_V3,
      wholeCertificates: true,
      alternativeRateBp: 0,
    });

    for (let i = 0; i < 3; i++) {
      expect(whole.today.milestones[i]!.nominal).toBeLessThanOrEqual(
        cont.today.milestones[i]!.nominal
      );
      expect(whole.minus2.milestones[i]!.nominal).toBeLessThanOrEqual(
        cont.minus2.milestones[i]!.nominal
      );
      expect(whole.minus4.milestones[i]!.nominal).toBeLessThanOrEqual(
        cont.minus4.milestones[i]!.nominal
      );
    }
  });

  it('matches hand calculation for whole-certificate roll with remainder and coupon at alternativeRate', () => {
    // 2 certs bought 2026-01-01, planned sale 2026-07-06 (186d, Monday), coupon 2026-04-01 of 4M/cert.
    const buy = '2026-01-01';
    const planSale = '2026-07-06';
    const altRateBp = 500; // 5.00%
    const lotInput: ProjectionLotInput = {
      lot: {
        id: 'HAND-1',
        quantity: 2,
        faceValue: FACE,
        purchaseDate: buy,
        rateTableId: PUBLIC_TABLE_V3.id,
        tierIndex: tierAtPurchase(PUBLIC_TABLE_V3, FACE, 2),
      },
      table: PUBLIC_TABLE_V3,
      coupons: [{ payDate: '2026-04-01', amountPerCertificate: 4_000_000 }],
      planSaleDate: planSale,
    };

    const sim = simulateReinvestScenario([lotInput], {
      today: '2026-07-06',
      reinvestTable: PUBLIC_TABLE_V3,
      horizonYears: 1,
      rollDay: 184,
      rateOffsetBp: 0,
      reinvest: true,
      wholeCertificates: true,
      alternativeRateBp: altRateBp,
      inflationBp: 0,
    });

    const initRet =
      2 * certificateReturn(FACE, rateFor(PUBLIC_TABLE_V3, 1, 186), 186);
    const couponAmt = 8_000_000;
    const couponExtra =
      growAtRate(couponAmt, altRateBp, '2026-04-01', planSale) - couponAmt;
    const rollCash = 2 * FACE + initRet + couponExtra;
    const certs = Math.floor(rollCash / FACE);
    const rem = rollCash - certs * FACE;
    expect(certs).toBe(2);
    expect(rem).toBeGreaterThan(0);

    const nextRoll = nextWeekday(addDays(planSale, 184));
    expect(nextRoll).toBe('2027-01-06');
    const roll1Ret =
      certs * certificateReturn(FACE, rateFor(PUBLIC_TABLE_V3, 1, 184), 184);
    const roll1Rem = growAtRate(rem, altRateBp, planSale, nextRoll);
    const roll1Cash = certs * FACE + roll1Ret + roll1Rem;

    const certs2 = Math.floor(roll1Cash / FACE);
    const rem2 = roll1Cash - certs2 * FACE;
    const endRet =
      certs2 * certificateReturn(FACE, rateFor(PUBLIC_TABLE_V3, 1, 181), 181);
    const endRem = growAtRate(rem2, altRateBp, nextRoll, '2027-07-06');
    const expectedEnd = Math.round(certs2 * FACE + endRet + endRem);

    const m1 = sim.milestones.find((m) => m.years === 1)!;
    expect(Math.abs(m1.nominal - expectedEnd)).toBeLessThanOrEqual(1);
  });

  it('finds the exact return-vs-coupons crossover date on a constructed case', () => {
    const lot: ProjectionLotInput = {
      lot: {
        id: 'CROSS-1',
        quantity: 1,
        faceValue: FACE,
        purchaseDate: '2026-01-01',
        rateTableId: PUBLIC_TABLE_V3.id,
        tierIndex: 0,
      },
      table: PUBLIC_TABLE_V3,
      coupons: [{ payDate: '2026-01-21', amountPerCertificate: 4_000_000 }],
      planSaleDate: '2026-12-31',
    };
    const res = buildReturnVsCouponsSeries([lot], '2026-06-01');
    expect(res.crossoverDate).toBe('2026-07-04');
  });

  it('returns null doubling time for 0% or negative effective annual rate', () => {
    expect(doublingTimeYears(0)).toBeNull();
    expect(doublingTimeYears(-0.02)).toBeNull();
    expect(doublingTimeYears(0.072)).toBeCloseTo(9.97, 1);
  });

  it('matches S1 bestSale exactly when horizon is before the first roll', () => {
    const ctx = {
      lot: {
        id: 'SHORT-H',
        quantity: 3,
        faceValue: FACE,
        purchaseDate: '2026-01-01',
        rateTableId: PUBLIC_TABLE_V3.id,
        tierIndex: 1,
      },
      table: PUBLIC_TABLE_V3,
      coupons: [{ payDate: '2026-04-01', amountPerCertificate: 4_000_000 }],
    };
    const opts = {
      from: '2026-12-01',
      horizon: '2027-03-01',
      alternativeRate: 500,
    };
    const s1 = bestSale(ctx, opts);
    const cmp = bestSaleWithReinvest(ctx, PUBLIC_TABLE_V3, opts, {
      rollDay: 184,
      wholeCertificates: true,
    });
    expect(cmp.withReinvest.saleDate).toBe(s1.saleDate);
    expect(cmp.withReinvest.daysHeld).toBe(s1.daysHeld);
    expect(cmp.dateDeltaDays).toBe(0);
    expect(Math.abs(cmp.valueDelta)).toBeLessThan(1e-6);
  });

  it('shows reinvest-ON advantage over a multi-year horizon vs S1 bestSale', () => {
    const ctx = {
      lot: {
        id: 'LONG-H',
        quantity: 3,
        faceValue: FACE,
        purchaseDate: '2026-06-15',
        rateTableId: PUBLIC_TABLE_V3.id,
        tierIndex: 1,
      },
      table: PUBLIC_TABLE_V3,
      coupons: [],
    };
    const opts = {
      from: '2026-12-20',
      horizon: '2029-12-20',
      alternativeRate: 500,
    };
    const cmp = bestSaleWithReinvest(ctx, PUBLIC_TABLE_V3, opts, {
      rollDay: 184,
      wholeCertificates: true,
    });
    expect(cmp.valueDelta).toBeGreaterThan(0);
  });

  it('Finding 23: multi-product reinvestment binds to each holding product table and face value regardless of order', () => {
    const tableA = {
      id: 'tbl-A',
      version: 1,
      effectiveFrom: '2025-01-01',
      effectiveTo: null,
      bands: [{ minDays: 1, maxDays: 1830 }],
      tiers: [{ minAmount: 0, maxAmount: null }],
      rates: [[900]], // 9.00%
    };
    const tableB = {
      id: 'tbl-B',
      version: 1,
      effectiveFrom: '2025-01-01',
      effectiveTo: null,
      bands: [{ minDays: 1, maxDays: 1830 }],
      tiers: [{ minAmount: 0, maxAmount: null }],
      rates: [[400]], // 4.00%
    };
    const lotA = {
      lot: {
        id: 'lot-A',
        purchaseDate: '2026-01-02',
        quantity: 2,
        faceValue: 100_000_000,
        rateTableId: 'tbl-A',
        tierIndex: 0,
      },
      table: tableA,
      coupons: [],
      planSaleDate: '2026-07-06',
      reinvestTable: tableA,
      reinvestFaceValue: 100_000_000,
    };
    const lotB = {
      lot: {
        id: 'lot-B',
        purchaseDate: '2026-01-02',
        quantity: 4,
        faceValue: 50_000_000,
        rateTableId: 'tbl-B',
        tierIndex: 0,
      },
      table: tableB,
      coupons: [],
      planSaleDate: '2026-07-06',
      reinvestTable: tableB,
      reinvestFaceValue: 50_000_000,
    };
    const ab = simulateReinvestScenario([lotA, lotB], {
      today: '2026-04-01',
      reinvestTable: tableA,
      horizonYears: 5,
      rollDay: 184,
      wholeCertificates: true,
      alternativeRateBp: 400,
    });
    const ba = simulateReinvestScenario([lotB, lotA], {
      today: '2026-04-01',
      reinvestTable: tableB,
      horizonYears: 5,
      rollDay: 184,
      wholeCertificates: true,
      alternativeRateBp: 400,
    });
    expect(ab.milestones.map((m) => m.nominal)).toEqual(
      ba.milestones.map((m) => m.nominal)
    );
  });

  it('Finding 24: weekend roll past a short final band handles earlier weekday or cash fallback without throwing', () => {
    const oneDayTable = {
      id: 'tbl-1d',
      version: 1,
      effectiveFrom: '2025-01-01',
      effectiveTo: null,
      bands: [{ minDays: 1, maxDays: 1 }],
      tiers: [{ minAmount: 0, maxAmount: null }],
      rates: [[600]],
    };
    const twoDayTable = {
      id: 'tbl-2d',
      version: 1,
      effectiveFrom: '2025-01-01',
      effectiveTo: null,
      bands: [{ minDays: 1, maxDays: 2 }],
      tiers: [{ minAmount: 0, maxAmount: null }],
      rates: [[600]],
    };

    // 2026-07-03 is Friday; Friday + 1 day = Saturday -> nextWeekday = Monday (3 days > maxDays 1)
    const fridayLot = {
      lot: {
        id: 'lot-fri',
        purchaseDate: '2026-07-02',
        quantity: 1,
        faceValue: 100_000_000,
        rateTableId: 'tbl-1d',
        tierIndex: 0,
      },
      table: oneDayTable,
      coupons: [],
      planSaleDate: '2026-07-03', // Friday
      reinvestTable: oneDayTable,
      reinvestFaceValue: 100_000_000,
    };
    const simFri = simulateReinvestScenario([fridayLot], {
      today: '2026-07-02',
      reinvestTable: oneDayTable,
      horizonYears: 1,
      rollDay: 1,
      wholeCertificates: true,
      alternativeRateBp: 500,
    });
    expect(simFri.milestones.length).toBeGreaterThan(0);

    // Thursday start on 2-day table: Thursday + 2 = Saturday -> earlier weekday Friday (1 day <= 2)
    const thuLot = {
      lot: {
        id: 'lot-thu',
        purchaseDate: '2026-07-01',
        quantity: 1,
        faceValue: 100_000_000,
        rateTableId: 'tbl-2d',
        tierIndex: 0,
      },
      table: twoDayTable,
      coupons: [],
      planSaleDate: '2026-07-02', // Thursday
      reinvestTable: twoDayTable,
      reinvestFaceValue: 100_000_000,
    };
    const simThu = simulateReinvestScenario([thuLot], {
      today: '2026-07-01',
      reinvestTable: twoDayTable,
      horizonYears: 1,
      rollDay: 2,
      wholeCertificates: true,
      alternativeRateBp: 500,
    });
    expect(simThu.milestones.length).toBeGreaterThan(0);

    // Also verify bestSaleWithReinvest on the 1-day Friday table does not throw
    const optRes = bestSaleWithReinvest(
      { lot: fridayLot.lot, table: oneDayTable, coupons: [] },
      oneDayTable,
      { from: '2026-07-02', horizon: '2026-07-10', alternativeRate: 500 },
      { rollDay: 1, rateOffsetBp: 0, wholeCertificates: true }
    );
    expect(optRes.withReinvest.value).toBeGreaterThan(0);
  });
});
