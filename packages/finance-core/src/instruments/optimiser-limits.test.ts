import { describe, expect, it, vi } from 'vitest';
import {
  addDays,
  addYears,
  bestSale,
  bestSaleWithReinvest,
  candidateDays,
  certificateReturn,
  couponsReceived,
  daysBetween,
  estimateOptimiserWork,
  growAtRate,
  lastBandDay,
  type LotContext,
  MAX_OPTIMISER_WORK,
  MAX_RATE,
  optimiserBoundsIssue,
  planCashNeed,
  type PlanOptions,
  rateFor,
  saleBreakdown,
  terminalValue,
  tierAtPurchase,
} from './index';
import { resolveRollDate } from './projection-helpers';
import { ctx, LOTS, makeLot, PUBLIC_TABLE_V3, TODAY } from './test-fixtures';

const steps = vi.hoisted(() => ({ taken: 0 }));

// Each priced day looks up one rate, and each reinvestment grows the leftover
// cash once, so these two calls count the work that is really done.
vi.mock('./rate-table', async (importOriginal) => {
  const original = await importOriginal<typeof import('./rate-table')>();
  return {
    ...original,
    rateFor: (...args: Parameters<typeof original.rateFor>) => {
      steps.taken++;
      return original.rateFor(...args);
    },
  };
});
vi.mock('./optimiser', async (importOriginal) => {
  const original = await importOriginal<typeof import('./optimiser')>();
  return {
    ...original,
    growForDays: (...args: Parameters<typeof original.growForDays>) => {
      steps.taken++;
      return original.growForDays(...args);
    },
  };
});

const plan = (horizon: string, alternativeRate = 500): PlanOptions => ({
  from: TODAY,
  horizon,
  alternativeRate,
});

/** Day-by-day reinvesting value from the public date-based functions only. */
function reinvestedValue(
  c: LotContext,
  daysHeld: number,
  opts: PlanOptions,
  rollDay: number,
  offset: number
): number {
  const saleDate = addDays(c.lot.purchaseDate, daysHeld);
  const face = c.lot.faceValue;
  let buyDate = saleDate;
  let cash = saleBreakdown(c.lot, c.table, c.coupons, saleDate).proceeds;
  for (;;) {
    const roll = resolveRollDate(buyDate, rollDay, PUBLIC_TABLE_V3);
    if (!roll || roll.sellDate > opts.horizon) break;
    const certs = Math.floor(cash / face);
    const rest = cash - certs * face;
    const tier = certs > 0 ? tierAtPurchase(PUBLIC_TABLE_V3, face, certs) : 0;
    const rate = Math.min(
      MAX_RATE,
      Math.max(0, rateFor(PUBLIC_TABLE_V3, tier, roll.held) + offset)
    );
    cash =
      certs * face +
      certs * certificateReturn(face, rate, roll.held) +
      growAtRate(rest, opts.alternativeRate, buyDate, roll.sellDate);
    buyDate = roll.sellDate;
  }
  let value = growAtRate(cash, opts.alternativeRate, buyDate, opts.horizon);
  for (const coupon of couponsReceived(c.lot, c.coupons, saleDate)) {
    if (coupon.payDate > opts.from) {
      value += growAtRate(
        c.lot.quantity * coupon.amountPerCertificate,
        opts.alternativeRate,
        coupon.payDate,
        opts.horizon
      );
    }
  }
  return value;
}

function firstMaximum(days: number[], valueOf: (day: number) => number) {
  let best = { daysHeld: -1, value: Number.NEGATIVE_INFINITY };
  for (const daysHeld of days) {
    const value = valueOf(daysHeld);
    if (value > best.value) best = { daysHeld, value };
  }
  return best;
}

describe('optimiser scan accuracy', () => {
  it('finds the same day and value as pricing every day by date', () => {
    for (const lot of LOTS) {
      const c = ctx(lot);
      for (const opts of [plan('2027-12-31'), plan('2030-06-30', 0)]) {
        const expected = firstMaximum(candidateDays(c, opts), (day) =>
          terminalValue(c, addDays(lot.purchaseDate, day), opts)
        );
        expect(bestSale(c, opts)).toEqual({
          saleDate: addDays(lot.purchaseDate, expected.daysHeld),
          ...expected,
        });
      }
    }
  });

  it.each([
    [184, 0, 500],
    [7, -200, 0],
    [1829, 100, 300],
  ])(
    'reinvests as the dated calculation does (roll %i, offset %i, rate %i)',
    (rollDay, rateOffsetBp, rate) => {
      const opts = plan('2032-12-31', rate);
      for (const lot of LOTS.slice(0, 2)) {
        const c = ctx(lot);
        const expected = firstMaximum(candidateDays(c, opts), (day) =>
          reinvestedValue(c, day, opts, rollDay, rateOffsetBp)
        );
        const { withReinvest } = bestSaleWithReinvest(
          c,
          PUBLIC_TABLE_V3,
          opts,
          {
            rollDay,
            rateOffsetBp,
          }
        );
        expect(withReinvest).toEqual({
          saleDate: addDays(lot.purchaseDate, expected.daysHeld),
          ...expected,
        });
      }
    }
  );

  it('rounds certificate returns and growth exactly at every size', () => {
    const exact = (face: number, rate: number, days: number) => {
      const n = BigInt(face) * BigInt(rate) * BigInt(days);
      return Number((2n * n + 3_650_000n) / 7_300_000n);
    };
    for (const face of [1, 73, 99_999_999, 100_000_000, 9_007_199_254_740]) {
      for (const rate of [1, 73, 910, MAX_RATE]) {
        for (const days of [1, 25, 184, 1830, 36_500]) {
          expect(certificateReturn(face, rate, days)).toBe(
            exact(face, rate, days)
          );
        }
      }
    }
    expect(growAtRate(3_650_001, 1, '2026-01-01', '2026-01-02')).toBe(
      3_650_002 + 1 / 3_650_000
    );
  });

  it('picks the smallest quantity that covers a cash need', () => {
    const c = ctx(LOTS[3] as (typeof LOTS)[number]);
    const need = '2026-12-21';
    const one = saleBreakdown(c.lot, c.table, c.coupons, need, 1).proceeds;
    const quantityFor = (amount: number) =>
      planCashNeed([c], amount, need, plan('2027-12-31')).options[0]?.quantity;
    expect(quantityFor(1)).toBe(1);
    expect(quantityFor(3 * one)).toBe(3);
    expect(quantityFor(3 * one + 1)).toBe(4);
    expect(quantityFor(12 * one + 1)).toBeUndefined();
  });
});

describe('optimiser limits', () => {
  it('accepts long normal plans and refuses excessive bounds', () => {
    const atLimit = addYears(TODAY, 50);
    expect(optimiserBoundsIssue(plan(atLimit), 184)).toBeNull();
    expect(optimiserBoundsIssue(plan(atLimit), null)).toBeNull();
    expect(optimiserBoundsIssue(plan(addDays(atLimit, 1)), null)).toMatch(
      /within 50 years/
    );
    expect(optimiserBoundsIssue(plan(addDays(TODAY, 600)), 1)).toBeNull();
    expect(optimiserBoundsIssue(plan(addDays(TODAY, 601)), 1)).toMatch(
      /Roll day is too short/
    );
  });

  it('never underestimates the reinvestments it will simulate', () => {
    const c = ctx(makeLot('W', 3, TODAY, 'v3'));
    const last = lastBandDay(PUBLIC_TABLE_V3);
    for (const rollDay of [1, 7, 184, last - 1, last]) {
      const opts = plan(addDays(TODAY, Math.min(600 * rollDay, 18_000)));
      const rollsFrom = new Map<string, number>();
      let rolls = 0;
      for (const day of candidateDays(c, opts).reverse()) {
        const chain: string[] = [];
        let date: string | null = addDays(c.lot.purchaseDate, day);
        while (date !== null && !rollsFrom.has(date)) {
          chain.push(date);
          const next = resolveRollDate(date, rollDay, PUBLIC_TABLE_V3);
          date =
            next && daysBetween(next.sellDate, opts.horizon) >= 0
              ? next.sellDate
              : null;
        }
        let count = date === null ? -1 : (rollsFrom.get(date) as number);
        for (const link of chain.reverse()) rollsFrom.set(link, ++count);
        rolls += count;
      }
      expect(
        estimateOptimiserWork(c, opts, { table: PUBLIC_TABLE_V3, rollDay })
      ).toBeGreaterThanOrEqual(rolls);
    }
  });

  it('limits the lots of a plan too short to have many sale days', () => {
    const lotsAccepted = (coupons: number, purchased: string, days: number) => {
      const c = {
        ...ctx(makeLot('W', 3, purchased, 'v3')),
        coupons: Array.from({ length: coupons }, (_, i) => ({
          amountPerCertificate: 1,
          payDate: addDays(purchased, 30 * (i + 1)),
        })),
      };
      const reinvest = { table: PUBLIC_TABLE_V3, rollDay: 184 };
      const opts = plan(addDays(TODAY, days));
      return MAX_OPTIMISER_WORK / estimateOptimiserWork(c, opts, reinvest);
    };
    // A lot takes about 45 microseconds and each of its coupons 4 more.
    expect(lotsAccepted(0, TODAY, 0)).toBeLessThan(20_000);
    expect(lotsAccepted(200, TODAY, 0)).toBeLessThan(1_000);
    // Bought after the horizon: no day to price, but the coupons are read.
    expect(lotsAccepted(200, addDays(TODAY, 1), 0)).toBeLessThan(2_000);
    // Ordinary portfolios stay far inside the budget.
    expect(lotsAccepted(20, TODAY, 365)).toBeGreaterThan(250);
    expect(MAX_OPTIMISER_WORK).toBeLessThanOrEqual(800_000);
  });

  it.each([
    ['daily rolls over the longest allowed horizon', 1, 600, 500],
    ['weekly rolls over 9 years', 7, 3_500, 0],
    ['monthly rolls over 20 years', 30, 7_300, 500],
    ['default rolls over 49 years', 184, 18_000, 500],
    ['no reinvesting', null, 18_000, 500],
  ] as const)(
    'takes no more steps than the budget: %s',
    (_, rollDay, horizonDays, rate) => {
      const opts = plan(addDays(TODAY, horizonDays), rate);
      const reinvest = rollDay
        ? { table: PUBLIC_TABLE_V3, rollDay }
        : undefined;
      expect(optimiserBoundsIssue(opts, rollDay)).toBeNull();
      for (const quantity of [1, 5_000]) {
        const c = ctx(makeLot('W', quantity, TODAY, 'v3'), '2076-12-31');
        const lots = Math.floor(
          MAX_OPTIMISER_WORK / estimateOptimiserWork(c, opts, reinvest)
        );
        expect(lots).toBeGreaterThan(0);
        steps.taken = 0;
        for (let i = 0; i < lots; i++) {
          if (rollDay) {
            bestSaleWithReinvest(c, PUBLIC_TABLE_V3, opts, { rollDay });
          } else bestSale(c, opts);
        }
        expect(steps.taken).toBeLessThanOrEqual(MAX_OPTIMISER_WORK);
        // Far fewer would mean the calls above no longer count the work.
        expect(steps.taken).toBeGreaterThan(MAX_OPTIMISER_WORK / 20);
      }
    }
  );
});
