import type { FinanceIncomeExpenseSummaryPoint } from '@tuturuuu/internal-api/finance';

export const presets = ['week', 'month', 'last30', 'year', 'custom'] as const;
export type Preset = (typeof presets)[number];
export type Interval = 'daily' | 'weekly' | 'monthly';
export interface Period {
  startDate: string;
  endDate: string;
}
export interface Flow {
  period: string;
  income: number;
  expense: number;
  net: number;
}
const day = 86400000;
function shift(date: string, delta: number) {
  return new Date(Date.parse(date) + day * delta).toISOString().slice(0, 10);
}
function monday(date: string) {
  return shift(date, -((new Date(date).getUTCDay() + 6) % 7));
}
export function days({ startDate, endDate }: Period) {
  return 1 + (Date.parse(endDate) - Date.parse(startDate)) / day;
}
function validDate(s?: string): s is string {
  return (
    !!s &&
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    shift(s, 0) === s
  );
}
export function validPeriod(p: Period) {
  return (
    validDate(p.startDate) &&
    validDate(p.endDate) &&
    days(p) > 0 &&
    days(p) <= 366
  );
}
export function previous(p: Period): Period {
  return {
    startDate: shift(p.startDate, -days(p)),
    endDate: shift(p.startDate, -1),
  };
}
export function presetPeriod(
  key: Exclude<Preset, 'custom'>,
  today: string
): Period {
  const startDate = {
    week: monday(today),
    month: today.slice(0, 7) + '-01',
    year: today.slice(0, 4) + '-01-01',
    last30: shift(today, -29),
  }[key];
  return { startDate, endDate: today };
}
export function resolvePeriod(
  input: Partial<Period> & { view?: string; period?: string },
  today: string
): { key: Preset; range: Period } {
  const { view, startDate, endDate } = input;
  if (validDate(startDate)) {
    const end = validDate(endDate) ? endDate : startDate;
    const range =
      view === 'month'
        ? {
            startDate: startDate.slice(0, 7) + '-01',
            endDate: new Date(
              Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0)
            )
              .toISOString()
              .slice(0, 10),
          }
        : view === 'year'
          ? {
              startDate: startDate.slice(0, 4) + '-01-01',
              endDate: end.slice(0, 4) + '-12-31',
            }
          : { startDate, endDate: end };
    if (validPeriod(range)) return { key: 'custom', range };
  }
  const key = presets.find((k) => k === input.period && k !== 'custom');
  const preset = key && key !== 'custom' ? key : 'month';
  return { key: preset, range: presetPeriod(preset, today) };
}
export function groupFlow(
  rows: FinanceIncomeExpenseSummaryPoint[],
  interval: Interval
): Flow[] {
  const result = new Map<string, Flow>();
  for (const { period, total_income, total_expense } of rows) {
    const date = period.slice(0, 10);
    const key =
      interval === 'daily'
        ? date
        : interval === 'weekly'
          ? monday(date)
          : date.slice(0, 7);
    const bucket = result.get(key) ?? {
      period: date,
      income: 0,
      expense: 0,
      net: 0,
    };
    bucket.income += total_income;
    bucket.expense += total_expense;
    bucket.net = bucket.income - bucket.expense;
    result.set(key, bucket);
  }
  return [...result.values()];
}
