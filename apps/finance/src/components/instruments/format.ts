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

export function formatRateBp(rateBp: number | null | undefined): string {
  if (rateBp === null || rateBp === undefined) return '—';
  return `${(rateBp / 100).toFixed(2).replace(/\.?0+$/u, '')}%`;
}

export function formatAnnualRate(
  rate: number | string | null | undefined
): string {
  if (rate === null || rate === undefined) return '—';
  const num = Number(rate);
  if (!Number.isFinite(num)) return '—';
  return `${num.toFixed(2).replace(/\.?0+$/u, '')}%`;
}
