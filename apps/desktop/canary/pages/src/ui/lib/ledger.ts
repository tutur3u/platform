import type { StoredRecord } from '../types';
import type { ChartTable } from './entry/table';

export const transactions = 'default-transactions';
const currencies = new Set(Intl.supportedValuesOf('currency'));
export type Dimension = 'category' | 'month';
export type Entry = {
  record: StoredRecord;
  currency: string;
  amount: bigint;
  date: string;
  month: string;
  category: string;
  kind: 'income' | 'expense' | 'transfer';
};

export function ledger(records: StoredRecord[]) {
  const entries: Entry[] = [];
  for (const record of records) {
    const { currency, amount_minor, date, kind, category } = record.data;
    const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
    if (!currencies.has(code) || typeof amount_minor !== 'number' ||
        !Number.isSafeInteger(amount_minor) || amount_minor <= 0 ||
        (kind !== 'income' && kind !== 'expense' && kind !== 'transfer') ||
        typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) continue;
    entries.push({ record, currency: code, amount: BigInt(amount_minor), kind, date,
      month: date.slice(0, 7), category: typeof category === 'string' ? category.trim() : '' });
  }
  entries.sort((a, b) => b.date.localeCompare(a.date));
  return { entries, invalid: records.length - entries.length };
}

// Keep the actual rows in each bucket so a drilldown always explains its totals.
export function breakdown(entries: Entry[], dimension: Dimension | 'currency') {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = entry[dimension];
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups];
}

export function totals(entries: Entry[]) {
  let income = 0n;
  let expense = 0n;
  for (const entry of entries) {
    if (entry.currency !== entries[0]?.currency) throw new Error('Group by currency first');
    if (entry.kind === 'income') income += entry.amount;
    if (entry.kind === 'expense') expense += entry.amount;
  }
  return { income, expense, net: income - expense };
}

const currencyFormat = (currency: string, language: string) => new Intl.NumberFormat(language, { style: 'currency', currency, currencyDisplay: 'code' });

/** The next month, as YYYY-MM. */
function after(month: string) {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return number === 12 ? `${String(year + 1).padStart(4, '0')}-01` : `${String(year).padStart(4, '0')}-${String(number + 1).padStart(2, '0')}`;
}

/** Months in a chart, so the bars stay readable. */
export const CHART_MONTHS = 24;
const CHART_CATEGORIES = 10;

/**
 * The totals of one currency as a table to draw, or null when a picture would say no more than the numbers.
 * Months are the latest ones with every month between them, and categories the largest expenses with the others together.
 */
export function chartOf(entries: Entry[], dimension: Dimension, language: string, words: { income: string; expense: string; over: string; none: string; others: string }): ChartTable | null {
  const currency = entries[0]?.currency;
  if (!currency) return null;
  const format = currencyFormat(currency, language);
  const scale = 10 ** format.resolvedOptions().maximumFractionDigits!;
  const unit = format.formatToParts(1)[0]!.type === 'currency' ? { before: currency, after: '' } : { before: '', after: currency };
  const series = (name: string, column: number, values: bigint[]) => ({ name, column, unit, values: values.map((value) => Number(value) / scale) });
  const groups = new Map(breakdown(entries, dimension).map(([key, rows]) => [key, totals(rows)]));
  if (dimension === 'month') {
    const used = [...groups].filter(([, { income, expense }]) => income || expense).map(([month]) => month).sort();
    const last = used.at(-1);
    if (used.length < 2 || !last) return null;
    const months: string[] = [];
    // A wrong year long ago would otherwise add hundreds of empty months.
    for (let month = used.slice(-CHART_MONTHS)[0]!; month <= last; month = after(month)) months.push(month);
    months.splice(0, months.length - CHART_MONTHS);
    return {
      labels: months, days: months.map((month) => ({ start: `${month}-01`, exact: 'month', text: month })), over: words.over,
      series: [series(words.income, 1, months.map((month) => groups.get(month)?.income ?? 0n)), series(words.expense, 2, months.map((month) => groups.get(month)?.expense ?? 0n))],
    };
  }
  const spent = [...groups].map(([name, { expense }]) => ({ name: name || words.none, expense })).filter(({ expense }) => expense > 0n)
    .sort((a, b) => a.expense < b.expense ? 1 : a.expense > b.expense ? -1 : 0);
  if (spent.length < 2) return null;
  const shown = spent.length > CHART_CATEGORIES ? spent.slice(0, CHART_CATEGORIES - 1) : spent;
  if (shown.length < spent.length) shown.push({ name: words.others, expense: spent.slice(shown.length).reduce((sum, { expense }) => sum + expense, 0n) });
  return { labels: shown.map(({ name }) => name), days: null, over: words.over, series: [series(words.expense, 1, shown.map(({ expense }) => expense))] };
}

export function money(currency: string, language: string) {
  const format = currencyFormat(currency, language);
  const digits = format.resolvedOptions().maximumFractionDigits!;
  const scale = 10n ** BigInt(digits);
  return (amount: bigint) => {
    const whole = amount / scale;
    const fraction = (amount < 0n ? -amount : amount) % scale;
    return format.formatToParts(amount < 0n && !whole ? -0 : whole)
      .map(part => part.type === 'fraction' ? String(fraction).padStart(digits, '0') : part.value).join('');
  };
}
