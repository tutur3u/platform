import { type AmountProblem, readAmount } from './amount-text';

/** The bank writes "from 100 million", or "over 100 million". */
export type LimitRule = 'from' | 'over';

export interface PeriodDraft {
  /** One rate for each group of amounts, as written. */
  rates: string[];
  /** The last day, as written. The first follows from the period before. */
  to: string;
}

export interface RatesDraft {
  from: string;
  limitRule: LimitRule | null;
  /** The amounts where the rate changes, as written. */
  limits: string[];
  periods: PeriodDraft[];
}

export interface NewRateTable {
  bands: Array<{ max_days: number; min_days: number }>;
  cells: Array<{ annual_rate: number; band_index: number; tier_index: number }>;
  effective_from: string;
  tiers: Array<{ max_amount: number | null; min_amount: number }>;
}

type NumberedProblem =
  | 'day_limit'
  | 'day_order'
  | 'last_day'
  | 'limit'
  | 'limit_order'
  | 'rate'
  | 'rate_limit';

export type DraftProblem =
  | { amount: AmountProblem; kind: 'amount' }
  | { kind: 'rule' }
  | { kind: 'start' }
  | { firstDay?: number; kind: NumberedProblem; number: number; tier?: number };

export const MAX_DAYS = 36_500;
export const MAX_LIMITS = 9;
export const MAX_PERIODS = 40;
export const MAX_RATE = 50;

/** A rate has one mark at most, so 8.6 and 8,6 are the same in any language. */
function readRate(text: string) {
  const rate = text.trim();
  return /^\d{1,2}(?:[.,]\d{1,2})?$/u.test(rate)
    ? Number(rate.replace(',', '.'))
    : null;
}

function readDay(text: string) {
  const day = text.trim();
  return /^\d{1,6}$/u.test(day) && Number(day) > 0 ? Number(day) : null;
}

/** The first day of a period, or null while the one before has no last day. */
export function firstDayOf(periods: PeriodDraft[], index: number) {
  if (index === 0) return 1;
  const before = readDay(periods[index - 1]?.to ?? '');
  return before === null ? null : before + 1;
}

function tiersOf(limits: number[], rule: LimitRule): NewRateTable['tiers'] {
  const lastBelow = limits.map((limit) =>
    rule === 'from' ? limit - 1 : limit
  );
  return [...lastBelow, null].map((max, index) => ({
    max_amount: max,
    min_amount: index === 0 ? 0 : lastBelow[index - 1]! + 1,
  }));
}

function readTiers(
  { limitRule, limits }: RatesDraft,
  locale: string
): DraftProblem | NewRateTable['tiers'] {
  const amounts: number[] = [];
  for (const [index, text] of limits.entries()) {
    const { amount, problem } = readAmount(text, locale);
    if (problem) return { amount: problem, kind: 'amount' };
    if (amount === null) return { kind: 'limit', number: index + 1 };
    if (amount <= (amounts.at(-1) ?? 0)) {
      return { kind: 'limit_order', number: index + 1 };
    }
    amounts.push(amount);
  }
  if (amounts.length > 0 && !limitRule) return { kind: 'rule' };
  return tiersOf(amounts, limitRule ?? 'from');
}

/** The groups of amounts, once every limit can be read. */
export function draftTiers(draft: RatesDraft, locale: string) {
  const tiers = readTiers(draft, locale);
  return Array.isArray(tiers) ? tiers : null;
}

/**
 * The table to save, or the first thing that is missing. A period starts the
 * day after the one before it and amounts follow on the same way, so neither
 * gaps nor overlaps can come out of it.
 */
export function readRates(
  draft: RatesDraft,
  locale: string
):
  | { problem: DraftProblem; table: null }
  | { problem: null; table: NewRateTable } {
  const refuse = (problem: DraftProblem) => ({ problem, table: null });
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(draft.from))
    return refuse({ kind: 'start' });
  const tiers = readTiers(draft, locale);
  if (!Array.isArray(tiers)) return refuse(tiers);

  const bands: NewRateTable['bands'] = [];
  const cells: NewRateTable['cells'] = [];
  for (const [index, period] of draft.periods.entries()) {
    const number = index + 1;
    const firstDay = (bands.at(-1)?.max_days ?? 0) + 1;
    const lastDay = readDay(period.to);
    if (lastDay === null) return refuse({ kind: 'last_day', number });
    if (lastDay < firstDay) {
      return refuse({ firstDay, kind: 'day_order', number });
    }
    if (lastDay > MAX_DAYS) return refuse({ kind: 'day_limit', number });
    bands.push({ max_days: lastDay, min_days: firstDay });
    for (const tier of tiers.keys()) {
      const rate = readRate(period.rates[tier] ?? '');
      if (rate === null) return refuse({ kind: 'rate', number, tier });
      if (rate > MAX_RATE) return refuse({ kind: 'rate_limit', number, tier });
      cells.push({ annual_rate: rate, band_index: index, tier_index: tier });
    }
  }
  return {
    problem: null,
    table: { bands, cells, effective_from: draft.from, tiers },
  };
}

/** About how many days a term has. Its real length depends on the months. */
export function termInDays(months: number) {
  return Math.round((months * 365) / 12);
}

/**
 * Whether the rates stop clearly before the term does. Banks count a month as 30
 * days or by the calendar, so neither of the two is called early.
 */
export function endsEarly({ bands }: NewRateTable, months: number) {
  return (bands.at(-1)?.max_days ?? 0) < months * 30;
}

/** Whether holding longer brings a lower rate somewhere in the table. */
export function hasFallingRate({ cells }: NewRateTable) {
  return cells.some((cell) =>
    cells.some(
      (next) =>
        next.tier_index === cell.tier_index &&
        next.band_index === cell.band_index + 1 &&
        next.annual_rate < cell.annual_rate
    )
  );
}
