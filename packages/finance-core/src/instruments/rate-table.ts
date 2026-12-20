import { toDayNumber } from './dates';
import type { IsoDate, RateTable } from './types';

/** Upper bound on a stored rate: 50% a year, in hundredths of a percent. */
export const MAX_RATE = 5_000;

export interface RateTableIssue {
  code:
    | 'no_bands'
    | 'band_order'
    | 'band_gap'
    | 'no_tiers'
    | 'tier_order'
    | 'tier_gap'
    | 'tier_open_end'
    | 'cell_missing'
    | 'cell_extra'
    | 'cell_range'
    | 'effective_range';
  message: string;
}

export interface RateTableWarning {
  code: 'rate_falls';
  bandIndex: number;
  tierIndex: number;
}

const isWhole = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n);

function parseDay(date: unknown): number | undefined {
  if (typeof date !== 'string') return undefined;
  try {
    return toDayNumber(date);
  } catch {
    return undefined;
  }
}

/**
 * Structural checks a table must pass before it is stored. Bands must start
 * at day 1 and run without gaps; tiers must start at 0, run without gaps
 * (bounds are inclusive, so the next tier starts one unit higher) and only
 * the last may be, and must be, open-ended. The rate grid has exactly one
 * row per band and one cell per tier. Both effective dates must parse. A
 * rate that falls as bands lengthen is legal and comes back as a warning.
 * Never throws on bad input: every problem is reported as an issue.
 */
export function validateRateTable(table: RateTable): {
  issues: RateTableIssue[];
  warnings: RateTableWarning[];
} {
  const issues: RateTableIssue[] = [];
  const warnings: RateTableWarning[] = [];
  const { bands, tiers, rates } = table;

  if (bands.length === 0) {
    issues.push({
      code: 'no_bands',
      message: 'A table needs at least one band.',
    });
  }
  bands.forEach((band, i) => {
    if (
      !isWhole(band.minDays) ||
      !isWhole(band.maxDays) ||
      band.minDays > band.maxDays
    ) {
      issues.push({
        code: 'band_order',
        message: `Band ${i + 1} has an invalid range.`,
      });
    }
    const expectedStart = i === 0 ? 1 : (bands[i - 1]?.maxDays ?? 0) + 1;
    if (band.minDays !== expectedStart) {
      issues.push({
        code: 'band_gap',
        message: `Band ${i + 1} should start at day ${expectedStart}.`,
      });
    }
  });

  if (tiers.length === 0) {
    issues.push({
      code: 'no_tiers',
      message: 'A table needs at least one tier.',
    });
  }
  tiers.forEach((tier, i) => {
    const last = i === tiers.length - 1;
    if (
      !isWhole(tier.minAmount) ||
      (tier.maxAmount !== null &&
        (!isWhole(tier.maxAmount) || tier.maxAmount < tier.minAmount))
    ) {
      issues.push({
        code: 'tier_order',
        message: `Tier ${i + 1} has an invalid range.`,
      });
    }
    const previousMax = i === 0 ? -1 : tiers[i - 1]?.maxAmount;
    if (
      previousMax === null ||
      previousMax === undefined ||
      tier.minAmount !== previousMax + 1
    ) {
      issues.push({
        code: 'tier_gap',
        message: `Tier ${i + 1} should start right after tier ${i}.`,
      });
    }
    if (!last && tier.maxAmount === null) {
      issues.push({
        code: 'tier_open_end',
        message: `Only the last tier may be open-ended.`,
      });
    }
    if (last && tier.maxAmount !== null) {
      issues.push({
        code: 'tier_open_end',
        message: 'The last tier must be open-ended.',
      });
    }
  });

  if (
    rates.length > bands.length ||
    rates.some((row) => !Array.isArray(row) || row.length > tiers.length)
  ) {
    issues.push({
      code: 'cell_extra',
      message: 'The rate grid has rows or cells beyond the bands and tiers.',
    });
  }

  bands.forEach((_, b) => {
    tiers.forEach((__, t) => {
      const rate = rates[b]?.[t];
      if (rate === undefined) {
        issues.push({
          code: 'cell_missing',
          message: `Missing rate for band ${b + 1}, tier ${t + 1}.`,
        });
      } else if (!isWhole(rate) || rate < 0 || rate > MAX_RATE) {
        issues.push({
          code: 'cell_range',
          message: `Rate for band ${b + 1}, tier ${t + 1} is out of range.`,
        });
      } else if (b > 0) {
        const previous = rates[b - 1]?.[t];
        if (previous !== undefined && rate < previous) {
          warnings.push({ code: 'rate_falls', bandIndex: b, tierIndex: t });
        }
      }
    });
  });

  const from = parseDay(table.effectiveFrom);
  const to = table.effectiveTo === null ? null : parseDay(table.effectiveTo);
  if (from === undefined || to === undefined) {
    issues.push({
      code: 'effective_range',
      message: 'An effective date is not a valid YYYY-MM-DD date.',
    });
  } else if (to !== null && to < from) {
    issues.push({
      code: 'effective_range',
      message: 'The table ends before it starts.',
    });
  }

  return { issues, warnings };
}

/** Last day held that the table prices (0 for a table without bands). */
export function lastBandDay(table: RateTable): number {
  return table.bands.at(-1)?.maxDays ?? 0;
}

/** Index of the band covering `days`, or -1 (day 0, or past the last band). */
export function findBandIndex(table: RateTable, days: number): number {
  return table.bands.findIndex((b) => days >= b.minDays && days <= b.maxDays);
}

/**
 * Tier pinned on a new lot: from the lot value at purchase (face value times
 * quantity). Bounds are inclusive. The tier never changes afterwards.
 */
export function tierAtPurchase(
  table: RateTable,
  faceValue: number,
  quantity: number
): number {
  if (
    !Number.isSafeInteger(faceValue) ||
    faceValue <= 0 ||
    !Number.isSafeInteger(quantity) ||
    quantity <= 0
  ) {
    throw new RangeError(
      'The face value and quantity must each be positive safe integers.'
    );
  }
  const amount = faceValue * quantity;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new RangeError('The lot value must be a positive safe integer.');
  }
  return findTierIndex(table, amount);
}

/** Tier for a lot value at purchase. Bounds are inclusive. */
export function findTierIndex(table: RateTable, amount: number): number {
  const index = table.tiers.findIndex(
    (t) =>
      amount >= t.minAmount && (t.maxAmount === null || amount <= t.maxAmount)
  );
  if (index < 0) throw new RangeError(`No tier covers amount ${amount}.`);
  return index;
}

/**
 * Rate for a pinned tier after `days` days held. Day 0 earns nothing. Past
 * the last band the table gives no rate, so this throws rather than silently
 * pricing the holding at 0.
 */
export function rateFor(
  table: RateTable,
  tierIndex: number,
  days: number
): number {
  if (days <= 0) return 0;
  const band = findBandIndex(table, days);
  if (band < 0) {
    throw new RangeError(
      `No band covers day ${days}; the table prices up to day ${lastBandDay(table)}.`
    );
  }
  const rate = table.rates[band]?.[tierIndex];
  if (rate === undefined)
    throw new RangeError(`No rate for tier ${tierIndex}.`);
  return rate;
}

/** The table in force on `date` (inclusive range), or undefined. */
export function tableInForce(
  tables: RateTable[],
  date: IsoDate
): RateTable | undefined {
  const day = toDayNumber(date);
  const matches = tables.filter(
    (t) =>
      toDayNumber(t.effectiveFrom) <= day &&
      (t.effectiveTo === null || day <= toDayNumber(t.effectiveTo))
  );
  if (matches.length > 1) {
    throw new RangeError(`More than one table is in force on ${date}.`);
  }
  return matches[0];
}
