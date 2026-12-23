import { FINANCE_HIDDEN_AMOUNT } from '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility';
import type { InstrumentLotRow, InstrumentProduct } from './types';

/** The currency a lot is held in, whatever the workspace uses today. */
export function lotCurrency(
  lot: Pick<InstrumentLotRow, 'product_id'>,
  products: InstrumentProduct[],
  fallback: string
): string {
  return products.find((p) => p.id === lot.product_id)?.currency ?? fallback;
}

export function formatInstrumentMoney(
  value: number | null | undefined,
  locale: string,
  currency: string,
  isConfidentialMasked: boolean
): string {
  if (value === null || value === undefined || isConfidentialMasked) {
    return FINANCE_HIDDEN_AMOUNT;
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'VND' ? 0 : 2,
    }).format(value);
  } catch {
    return new Intl.NumberFormat(locale).format(value);
  }
}

const isVietnamese = (locale: string) => locale.startsWith('vi');

/** A yearly rate in hundredths of a percent, written as the language does. */
export function formatRate(
  rateBp: number | null | undefined,
  locale: string
): string {
  if (rateBp === null || rateBp === undefined) return '—';
  const percent = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    minimumFractionDigits: 1,
  }).format(rateBp / 100);
  return `${percent}%`;
}

export type DayStyle = 'full' | 'short' | 'weekday' | 'weekdayYear';

const DAY_OPTIONS: Record<DayStyle, Intl.DateTimeFormatOptions> = {
  full: { day: 'numeric', month: 'short', year: 'numeric' },
  short: { day: 'numeric', month: 'short' },
  weekday: { day: 'numeric', month: 'short', weekday: 'short' },
  weekdayYear: {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
    year: 'numeric',
  },
};

/** A calendar date (YYYY-MM-DD) in words, without moving it between zones. */
export function formatDay(
  date: string | null | undefined,
  locale: string,
  style: DayStyle = 'full'
): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/u.exec(date ?? '');
  if (!parts) return date || '—';
  const [, year, month, day] = parts;
  const at = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return date || '—';
  if (!isVietnamese(locale)) {
    return new Intl.DateTimeFormat('en-GB', {
      ...DAY_OPTIONS[style],
      timeZone: 'UTC',
    })
      .format(at)
      .replace(',', '');
  }
  const short = `${day}/${month}`;
  if (style === 'short') return short;
  const full = `${short}/${year}`;
  if (style === 'full') return full;
  const weekday = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'UTC',
    weekday: 'long',
  }).format(at);
  // Vietnamese numbers the weekdays, except Sunday: thứ Hai, but chủ nhật.
  const name = weekday.replace(/^T/u, 't').replace('Chủ Nhật', 'chủ nhật');
  return `${name}, ${style === 'weekday' ? short : full}`;
}
