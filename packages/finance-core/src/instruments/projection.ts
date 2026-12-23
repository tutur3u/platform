import { addDays, fromDayNumber, toDayNumber } from './dates';
import {
  bestSale,
  growForDays,
  type LotContext,
  type PlanOptions,
} from './optimiser';
import {
  addYears,
  couponReinvestInterest,
  DEFAULT_HORIZON_YEARS,
  DEFAULT_INFLATION_BP,
  DEFAULT_ROLL_DAY,
  deflateAmount,
  doublingTimeYears,
  effectiveAnnualRate,
  initialLotReturn,
  nextWeekday,
  type ProjectionLotInput,
  prevWeekday,
  resolveRollDate,
  tierForAmount,
} from './projection-helpers';
import { lastBandDay, MAX_RATE, rateFor, tierAtPurchase } from './rate-table';
import { createSaleScan } from './sale-scan';
import type { IsoDate, RateTable } from './types';
import {
  certificatePrice,
  certificateReturn,
  couponsReceived,
  lastSaleDate,
} from './valuation';

export {
  addYears,
  DEFAULT_HORIZON_YEARS,
  DEFAULT_INFLATION_BP,
  DEFAULT_ROLL_DAY,
  deflateAmount,
  doublingTimeYears,
  effectiveAnnualRate,
  nextWeekday,
  type ProjectionLotInput,
  prevWeekday,
};

export interface LotReturnSeriesPoint {
  date: IsoDate;
  isProjected: boolean;
  byLot: Record<string, number>;
  total: number;
}

/**
 * Daily table return per lot from earliest purchase date to latest planned sale
 * date, split by `today` (`isProjected = date > today`).
 */
export function buildLotReturnSeries(
  lots: ProjectionLotInput[],
  today: IsoDate
): LotReturnSeriesPoint[] {
  if (lots.length === 0) return [];
  const startDay = Math.min(
    ...lots.map((l) => toDayNumber(l.lot.purchaseDate))
  );
  const endDay = Math.max(...lots.map((l) => toDayNumber(l.planSaleDate)));
  const todayDay = toDayNumber(today);
  const points: LotReturnSeriesPoint[] = [];
  const dated = lots.map((item) => ({
    item,
    buyDay: toDayNumber(item.lot.purchaseDate),
    planDay: toDayNumber(item.planSaleDate),
  }));

  for (let d = startDay; d <= endDay; d++) {
    const date = fromDayNumber(d);
    const byLot: Record<string, number> = {};
    let total = 0;
    for (const { item, buyDay, planDay } of dated) {
      if (d <= buyDay) {
        byLot[item.lot.id] = 0;
        continue;
      }
      const held = Math.min(d, planDay) - buyDay;
      const ret = initialLotReturn(item, held);
      byLot[item.lot.id] = ret;
      total += ret;
    }
    points.push({ date, isProjected: d > todayDay, byLot, total });
  }
  return points;
}

export interface ReturnVsCouponsPoint {
  date: IsoDate;
  isProjected: boolean;
  cumulativeReturn: number;
  cumulativeCoupons: number;
}

export interface ReturnVsCouponsResult {
  series: ReturnVsCouponsPoint[];
  /** First date where cumulative table return reaches or exceeds cumulative coupons after lagging behind (null if none). */
  crossoverDate: IsoDate | null;
}

/**
 * Cumulative table return against cumulative coupons received across the portfolio,
 * plus the first crossover date where return overtakes coupons.
 */
export function buildReturnVsCouponsSeries(
  lots: ProjectionLotInput[],
  today: IsoDate,
  retSeries = buildLotReturnSeries(lots, today)
): ReturnVsCouponsResult {
  let sawCouponsAhead = false;
  let crossoverDate: IsoDate | null = null;
  const lastDate = retSeries.at(-1)?.date;
  const payments = lots
    .flatMap(({ lot, coupons }) =>
      (lastDate ? couponsReceived(lot, coupons, lastDate) : []).map((c) => ({
        payDate: c.payDate,
        amount: lot.quantity * c.amountPerCertificate,
      }))
    )
    .sort((a, b) => (a.payDate < b.payDate ? -1 : 1));
  let paid = 0;
  let cumCoupons = 0;

  const series: ReturnVsCouponsPoint[] = retSeries.map((pt) => {
    for (
      let payment = payments[paid];
      payment && payment.payDate <= pt.date;
      payment = payments[++paid]
    ) {
      cumCoupons += payment.amount;
    }
    if (cumCoupons > pt.total) {
      sawCouponsAhead = true;
    } else if (
      sawCouponsAhead &&
      crossoverDate === null &&
      cumCoupons > 0 &&
      pt.total >= cumCoupons
    ) {
      crossoverDate = pt.date;
    }
    return {
      date: pt.date,
      isProjected: pt.isProjected,
      cumulativeReturn: pt.total,
      cumulativeCoupons: cumCoupons,
    };
  });

  return { series, crossoverDate };
}

export interface ReinvestOptions {
  today: IsoDate;
  reinvestTable: RateTable;
  horizonYears?: number;
  rollDay?: number;
  /** Rate offset in hundredths of a percent (e.g. 0, -200, -400). */
  rateOffsetBp?: number;
  reinvest?: boolean;
  /** PO decision: default true (whole certificates + remainder & coupons at alternativeRate). Set false only for continuous reference parity. */
  wholeCertificates?: boolean;
  /** Face value for new rolled certificates (defaults to first lot faceValue or 100M). */
  faceValue?: number;
  /** Alternative yield in hundredths of a percent for remainder & coupons in whole-certificate mode. */
  alternativeRateBp?: number;
  /** Annual inflation in hundredths of a percent (default 400 = 4%). */
  inflationBp?: number;
}

export interface ProjectionMilestonePoint {
  years: number;
  date: IsoDate;
  nominal: number;
  real: number;
  effectiveAnnualRate: number;
  doublingYears: number | null;
}

export interface ScenarioSeriesPoint {
  date: IsoDate;
  nominal: number;
  real: number;
}

export interface ReinvestScenarioResult {
  rateOffsetBp: number;
  reinvest: boolean;
  wholeCertificates: boolean;
  startValue: number;
  weeklySeries: ScenarioSeriesPoint[];
  milestones: ProjectionMilestonePoint[];
}

export function simulateReinvestScenario(
  lots: ProjectionLotInput[],
  opts: ReinvestOptions
): ReinvestScenarioResult {
  const horizonYears = opts.horizonYears ?? DEFAULT_HORIZON_YEARS;
  const rollDay = opts.rollDay ?? DEFAULT_ROLL_DAY;
  const rateOffsetBp = opts.rateOffsetBp ?? 0;
  const reinvest = opts.reinvest ?? true;
  const wholeCertificates = opts.wholeCertificates ?? true;
  const defaultFaceValue = opts.faceValue;
  const altRateBp = opts.alternativeRateBp ?? 0;
  const inflationBp = opts.inflationBp ?? DEFAULT_INFLATION_BP;

  if (
    !Number.isInteger(horizonYears) ||
    horizonYears < 1 ||
    horizonYears > 50
  ) {
    throw new RangeError('horizonYears must be an integer between 1 and 50.');
  }
  if (!Number.isInteger(rollDay) || rollDay < 1) {
    throw new RangeError('rollDay must be a positive integer.');
  }
  if (
    lots.every((l) => !l.reinvestTable) &&
    rollDay > lastBandDay(opts.reinvestTable)
  ) {
    throw new RangeError(
      'rollDay must lie within the reinvest rate table bands.'
    );
  }
  if (
    !Number.isSafeInteger(rateOffsetBp) ||
    !Number.isFinite(inflationBp) ||
    inflationBp < 0 ||
    inflationBp > MAX_RATE
  ) {
    throw new RangeError('Rates and inflation must be finite and in range.');
  }
  if (
    !Number.isSafeInteger(altRateBp) ||
    altRateBp < 0 ||
    altRateBp > MAX_RATE
  ) {
    throw new RangeError(
      `alternativeRateBp must be a safe integer in 0..${MAX_RATE}.`
    );
  }
  if (
    defaultFaceValue !== undefined &&
    (!Number.isSafeInteger(defaultFaceValue) || defaultFaceValue <= 0)
  ) {
    throw new RangeError('faceValue must be a positive safe integer.');
  }

  const startDay = toDayNumber(opts.today);
  const endDate = addYears(opts.today, horizonYears);
  const endDay = toDayNumber(endDate);

  type SimSlot = {
    kind: 'old' | 'new' | 'cash' | 'cash_alt';
    input: ProjectionLotInput;
    reinvestTable: RateTable;
    faceValue: number;
    buyDay: number;
    buyDate: IsoDate;
    sellDay: number;
    sellDate: IsoDate;
    amt: number;
    certs: number;
    tierIndex: number;
    remainder: number;
  };

  const slots: SimSlot[] = lots.map((input) => {
    const slotFaceValue =
      input.reinvestFaceValue ?? defaultFaceValue ?? input.lot.faceValue;
    if (!Number.isSafeInteger(slotFaceValue) || slotFaceValue <= 0) {
      throw new RangeError('faceValue must be a positive safe integer.');
    }
    return {
      kind: 'old',
      input,
      reinvestTable: input.reinvestTable ?? opts.reinvestTable,
      faceValue: slotFaceValue,
      buyDay: toDayNumber(input.lot.purchaseDate),
      buyDate: input.lot.purchaseDate,
      sellDay: toDayNumber(input.planSaleDate),
      sellDate: input.planSaleDate,
      amt:
        input.initialValue ?? input.lot.quantity * certificatePrice(input.lot),
      certs: input.lot.quantity,
      tierIndex: input.lot.tierIndex,
      remainder: 0,
    };
  });

  const lastIdx = endDay - startDay;
  const milestoneYears = [5, 10, 20].filter((y) => y <= horizonYears);
  if (!milestoneYears.includes(horizonYears)) milestoneYears.push(horizonYears);
  const milestoneDates = milestoneYears.map((years) => {
    const date = addYears(opts.today, years);
    return { years, date, idx: toDayNumber(date) - startDay };
  });

  // Only the days shown are priced. Reinvestments between them are still made
  // on their own dates.
  const weeklyIdx: number[] = [];
  for (let i = 0; i <= lastIdx; i += 7) weeklyIdx.push(i);
  if (lastIdx % 7 !== 0) weeklyIdx.push(lastIdx);
  const pricedIdx = [
    ...new Set([...weeklyIdx, ...milestoneDates.map((m) => m.idx)]),
  ].sort((a, b) => a - b);
  const nominalAt = new Map<number, number>();

  for (const idx of pricedIdx) {
    const d = startDay + idx;
    let tot = 0;
    for (const s of slots) {
      while (d >= s.sellDay) {
        const held = s.sellDay - s.buyDay;
        let saleVal: number;
        if (s.kind === 'old') {
          saleVal =
            s.amt +
            initialLotReturn(s.input, held) +
            (wholeCertificates
              ? couponReinvestInterest(s.input, s.sellDay, altRateBp)
              : 0);
        } else if (wholeCertificates) {
          const r = Math.min(
            MAX_RATE,
            Math.max(
              0,
              rateFor(s.reinvestTable, s.tierIndex, held) + rateOffsetBp
            )
          );
          const certRet =
            s.certs > 0 ? s.certs * certificateReturn(s.faceValue, r, held) : 0;
          const remVal = growForDays(s.remainder, altRateBp, held);
          saleVal = s.certs * s.faceValue + certRet + remVal;
        } else {
          const tIdx = tierForAmount(s.reinvestTable, s.amt);
          const r = Math.min(
            MAX_RATE,
            Math.max(0, rateFor(s.reinvestTable, tIdx, held) + rateOffsetBp)
          );
          saleVal = growForDays(s.amt, r, held);
        }

        if (reinvest) {
          const nextRoll = resolveRollDate(
            s.sellDate,
            rollDay,
            s.reinvestTable
          );
          if (nextRoll) {
            s.kind = 'new';
            s.buyDay = s.sellDay;
            s.buyDate = s.sellDate;
            s.sellDay = toDayNumber(nextRoll.sellDate);
            s.sellDate = nextRoll.sellDate;
            s.amt = saleVal;
            if (wholeCertificates) {
              const nCerts = Math.floor(saleVal / s.faceValue);
              s.certs = nCerts;
              s.remainder = saleVal - nCerts * s.faceValue;
              s.tierIndex =
                nCerts > 0
                  ? tierAtPurchase(s.reinvestTable, s.faceValue, nCerts)
                  : 0;
            }
          } else {
            s.kind = 'cash_alt';
            s.buyDay = s.sellDay;
            s.buyDate = s.sellDate;
            s.amt = saleVal;
            s.certs = 0;
            s.remainder = saleVal;
            s.sellDay = Number.MAX_SAFE_INTEGER;
          }
        } else {
          s.kind = 'cash';
          s.amt = saleVal;
          s.certs = 0;
          s.remainder = saleVal;
          s.sellDay = Number.MAX_SAFE_INTEGER;
        }
      }

      const heldNow = d - s.buyDay;
      if (s.kind === 'cash' || heldNow <= 0) {
        tot += s.amt;
      } else if (s.kind === 'cash_alt') {
        tot += growForDays(s.amt, altRateBp, heldNow);
      } else if (s.kind === 'old') {
        tot +=
          s.amt +
          initialLotReturn(s.input, heldNow) +
          (wholeCertificates
            ? couponReinvestInterest(s.input, d, altRateBp)
            : 0);
      } else if (wholeCertificates) {
        const r = Math.min(
          MAX_RATE,
          Math.max(
            0,
            rateFor(s.reinvestTable, s.tierIndex, heldNow) + rateOffsetBp
          )
        );
        const certRet =
          s.certs > 0
            ? s.certs * certificateReturn(s.faceValue, r, heldNow)
            : 0;
        const remVal = growForDays(s.remainder, altRateBp, heldNow);
        tot += s.certs * s.faceValue + certRet + remVal;
      } else {
        const tIdx = tierForAmount(s.reinvestTable, s.amt);
        const r = Math.min(
          MAX_RATE,
          Math.max(0, rateFor(s.reinvestTable, tIdx, heldNow) + rateOffsetBp)
        );
        tot += growForDays(s.amt, r, heldNow);
      }
    }
    nominalAt.set(idx, tot);
  }

  const startValue = nominalAt.get(0) ?? 0;

  const weeklySeries: ScenarioSeriesPoint[] = weeklyIdx.map((idx) => {
    const raw = nominalAt.get(idx) ?? startValue;
    return {
      date: fromDayNumber(startDay + idx),
      nominal: Math.round(raw),
      real: Math.round(deflateAmount(raw, inflationBp, idx)),
    };
  });

  const milestones: ProjectionMilestonePoint[] = milestoneDates.map((m) => {
    const { years, date, idx } = m;
    const rawNominal = nominalAt.get(idx) ?? startValue;
    const nominal = Math.round(rawNominal);
    const real = Math.round(deflateAmount(rawNominal, inflationBp, idx));
    const eff = effectiveAnnualRate(startValue, rawNominal, idx);
    return {
      years,
      date,
      nominal,
      real,
      effectiveAnnualRate: eff,
      doublingYears: doublingTimeYears(eff),
    };
  });

  return {
    rateOffsetBp,
    reinvest,
    wholeCertificates,
    startValue: Math.round(startValue),
    weeklySeries,
    milestones,
  };
}

export interface FourScenarioProjection {
  today: ReinvestScenarioResult;
  minus2: ReinvestScenarioResult;
  minus4: ReinvestScenarioResult;
  noReinvest: ReinvestScenarioResult;
}

export function simulateFourScenarios(
  lots: ProjectionLotInput[],
  opts: Omit<ReinvestOptions, 'rateOffsetBp' | 'reinvest'> & {
    baseRateOffsetBp?: number;
  }
): FourScenarioProjection {
  const baseOffset = opts.baseRateOffsetBp ?? 0;
  return {
    today: simulateReinvestScenario(lots, {
      ...opts,
      rateOffsetBp: baseOffset,
      reinvest: true,
    }),
    minus2: simulateReinvestScenario(lots, {
      ...opts,
      rateOffsetBp: baseOffset - 200,
      reinvest: true,
    }),
    minus4: simulateReinvestScenario(lots, {
      ...opts,
      rateOffsetBp: baseOffset - 400,
      reinvest: true,
    }),
    noReinvest: simulateReinvestScenario(lots, {
      ...opts,
      rateOffsetBp: baseOffset,
      reinvest: false,
    }),
  };
}

export interface BestSaleWithReinvestResult {
  baseline: { saleDate: IsoDate; daysHeld: number; value: number };
  withReinvest: { saleDate: IsoDate; daysHeld: number; value: number };
  dateDeltaDays: number;
  valueDelta: number;
}

/**
 * Rolls sale proceeds from table to table until the horizon, then grows the
 * rest at the alternative rate. The days each roll is held depend only on the
 * weekday it starts on, so dates and certificate returns are worked out once.
 */
function createRoller(
  horizonDay: number,
  reinvestTable: RateTable,
  opts: {
    rollDay: number;
    rateOffsetBp: number;
    alternativeRateBp: number;
    faceValue: number;
    wholeCertificates: boolean;
  }
): (
  initialCash: number,
  startDay: number
) => { value: number; rolled: boolean } {
  const heldByWeekday = Array.from(
    { length: 7 },
    (_, day) =>
      resolveRollDate(fromDayNumber(day), opts.rollDay, reinvestTable)?.held
  );
  const rateAt = (tier: number, held: number) =>
    Math.min(
      MAX_RATE,
      Math.max(0, rateFor(reinvestTable, tier, held) + opts.rateOffsetBp)
    );
  const returns: (number | undefined)[][] = heldByWeekday.map(() => []);

  // Consecutive rolls usually buy the same number of certificates.
  let tieredCerts = 0;
  let tier = 0;

  return (initialCash, startDay) => {
    let buyDay = startDay;
    let cash = initialCash;
    let rolled = false;
    while (true) {
      const weekday = ((buyDay % 7) + 7) % 7;
      const held = heldByWeekday[weekday];
      if (held === undefined || buyDay + held > horizonDay) break;
      rolled = true;
      if (opts.wholeCertificates) {
        const certs = Math.floor(cash / opts.faceValue);
        const remainder = cash - certs * opts.faceValue;
        let certRet = 0;
        if (certs > 0) {
          if (certs !== tieredCerts) {
            tier = tierAtPurchase(reinvestTable, opts.faceValue, certs);
            tieredCerts = certs;
          }
          const cached = returns[weekday] as (number | undefined)[];
          certRet =
            certs *
            (cached[tier] ??= certificateReturn(
              opts.faceValue,
              rateAt(tier, held),
              held
            ));
        }
        cash =
          certs * opts.faceValue +
          certRet +
          growForDays(remainder, opts.alternativeRateBp, held);
      } else {
        const rate = rateAt(tierForAmount(reinvestTable, cash), held);
        cash = growForDays(cash, rate, held);
      }
      buyDay += held;
    }
    return {
      value: growForDays(cash, opts.alternativeRateBp, horizonDay - buyDay),
      rolled,
    };
  };
}

export function bestSaleWithReinvest(
  ctx: LotContext,
  reinvestTable: RateTable,
  planOpts: PlanOptions,
  reinvestOpts: {
    rollDay?: number;
    rateOffsetBp?: number;
    wholeCertificates?: boolean;
  } = {}
): BestSaleWithReinvestResult {
  const baseline = bestSale(ctx, planOpts);
  const rollDay = reinvestOpts.rollDay ?? DEFAULT_ROLL_DAY;
  const rateOffsetBp = reinvestOpts.rateOffsetBp ?? 0;
  const wholeCertificates = reinvestOpts.wholeCertificates ?? true;

  if (
    !Number.isInteger(rollDay) ||
    rollDay < 1 ||
    rollDay > lastBandDay(reinvestTable)
  ) {
    throw new RangeError(
      'rollDay must lie within the reinvest rate table bands.'
    );
  }
  if (!Number.isSafeInteger(rateOffsetBp)) {
    throw new RangeError('rateOffsetBp must be a safe integer.');
  }

  const fromDay = toDayNumber(planOpts.from);
  const horizonDay = toDayNumber(planOpts.horizon);
  const scan = createSaleScan(ctx, planOpts);
  const roll = createRoller(horizonDay, reinvestTable, {
    rollDay,
    rateOffsetBp,
    alternativeRateBp: planOpts.alternativeRate,
    faceValue: ctx.lot.faceValue,
    wholeCertificates,
  });
  const coupons = scan.coupons
    .filter((c) => c.payDay > fromDay && c.payDay <= horizonDay)
    .map((c) => ({
      payDay: c.payDay,
      grown: growForDays(
        ctx.lot.quantity * c.amountPerCertificate,
        planOpts.alternativeRate,
        horizonDay - c.payDay
      ),
    }));

  let anyRolled = false;
  let best: { daysHeld: number; value: number } | null = null;

  for (let d = scan.firstDay; d <= scan.lastDay; d++) {
    const saleDay = scan.buyDay + d;
    const rollRes = roll(scan.proceedsAt(d), saleDay);
    if (rollRes.rolled) anyRolled = true;
    let value = rollRes.value;
    for (const c of coupons) {
      if (c.payDay <= saleDay) value += c.grown;
    }
    if (best === null || value > best.value) {
      best = { daysHeld: d, value };
    }
  }

  if (!best) {
    throw new RangeError(
      `Lot ${ctx.lot.id} cannot be sold on or after ${planOpts.from} (last sale date ${lastSaleDate(ctx.lot, ctx.table)}).`
    );
  }

  const finalBest = anyRolled
    ? { saleDate: addDays(ctx.lot.purchaseDate, best.daysHeld), ...best }
    : baseline;

  return {
    baseline,
    withReinvest: finalBest,
    dateDeltaDays: finalBest.daysHeld - baseline.daysHeld,
    valueDelta: finalBest.value - baseline.value,
  };
}
