import { dateLocale, dayOf } from './dates';
import { addDays, daysText, type Period, type Step, stepEnd, stepStart, stepText } from './usage-period';

export type ChartStep = Step | 'hour';
export interface UsageRow {
  name: string; requests: number; tokens: number | null; cost: number | null;
  /** The cost is a lower limit. */
  low?: boolean;
}
/** One column of the chart: a stretch of time with a sum, also when nothing happened in it. */
export interface Column extends UsageRow {
  /** Its first and last moment, within the chosen days. */
  from: number; to: number;
  /** Still to come. */
  later: boolean;
  /** For the axis, and in full. */
  short: string; label: string;
}

/** Fewer columns than this would leave a chart of one or two bars. */
const LEAST = 7;
const nothing = { requests: 0, tokens: 0, cost: 0 };

/**
 * The chosen days as columns, those without use too. Days before the first use are left out, down to a week: they say
 * nothing and would only push the others together.
 */
export function usageColumns(rows: readonly UsageRow[], period: Pick<Period, 'start' | 'end' | 'first' | 'last'>, step: ChartStep, language: string, now = Date.now()): Column[] {
  const found = new Map(rows.map((row) => [row.name, row]));
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(dateLocale(language), { ...options, timeZone: 'UTC' });
  if (step === 'hour') return Array.from({ length: 24 }, (_, hour) => {
    const name = `${period.start}T${String(hour).padStart(2, '0')}`;
    const from = Date.parse(`${name}:00:00`);
    const to = hour === 23 ? period.last : Date.parse(`${period.start}T${String(hour + 1).padStart(2, '0')}:00:00`) - 1;
    return { ...nothing, ...found.get(name), name, from, to, later: from > now, short: `${hour}:00`, label: `${hour}:00–${hour + 1}:00` };
  });
  const used = rows.filter((row) => row.requests > 0).map((row) => row.name).sort()[0];
  let start = stepStart(period.start, step);
  if (step === 'day' && used) start = [period.start, [used, addDays(period.end, 1 - LEAST)].sort()[0]!].sort()[1]!;
  const names: string[] = [];
  for (let name = start; name <= period.end || (step === 'day' && names.length < LEAST); name = addDays(stepEnd(name, step), 1)) names.push(name);
  const short = format(step === 'month' ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
  return names.map((name) => {
    const [first, last] = [name < period.start ? period.start : name, stepEnd(name, step) > period.end && name <= period.end ? period.end : stepEnd(name, step)];
    const from = Date.parse(`${first}T00:00:00`);
    // A week or month that the chosen days cut says only the days that are in it.
    const whole = first === name && last === stepEnd(name, step);
    return { ...nothing, ...found.get(name), name, from, to: Date.parse(`${last}T23:59:59.999`), later: from > now || name > period.end,
      short: short.format(dayOf(name)!), label: whole ? stepText(name, step, language) : daysText(first, last, language) };
  });
}

/** The top of the axis: the next round figure whose half is round as well. */
export function axisTop(most: number, whole: boolean) {
  if (!(most > 0)) return whole ? 2 : 1;
  const size = 10 ** Math.floor(Math.log10(most));
  const top = [1, 2, 4, 6, 8, 10].find((times) => times * size >= most * 0.999999)! * size;
  return whole ? Math.max(2, top % 2 ? top * 2 : top) : Number(top.toPrecision(3));
}
