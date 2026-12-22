import type { StoredRecord } from '../../types';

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

export function money(currency: string, language: string) {
  const format = new Intl.NumberFormat(language, { style: 'currency', currency, currencyDisplay: 'code' });
  const digits = format.resolvedOptions().maximumFractionDigits!;
  const scale = 10n ** BigInt(digits);
  return (amount: bigint) => {
    const whole = amount / scale;
    const fraction = (amount < 0n ? -amount : amount) % scale;
    return format.formatToParts(amount < 0n && !whole ? -0 : whole)
      .map(part => part.type === 'fraction' ? String(fraction).padStart(digits, '0') : part.value).join('');
  };
}
