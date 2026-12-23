'use client';

import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility';
import { useLocale, useTranslations } from 'next-intl';
import {
  type DayStyle,
  formatDay,
  formatInstrumentMoney,
  formatRate,
} from './format';
import type { InstrumentProduct, RateTableTier } from './types';

interface MoneyOptions {
  currency: string;
  /** The amount belongs to a certificate this person may not see. */
  hidden?: boolean;
}

/** Amounts, dates, rates and names, written as the page's language does. */
export function useInstrumentFormat() {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const { isConfidential: amountsHidden } = useFinanceConfidentialVisibility();

  // A missing amount is a dash. Only an amount kept from the reader is masked,
  // so figures that failed to load never look hidden.
  const money = (
    amount: number | null | undefined,
    { currency, hidden = false }: MoneyOptions
  ) => {
    if (amountsHidden || hidden) return FINANCE_HIDDEN_AMOUNT;
    if (amount === null || amount === undefined) return '—';
    return formatInstrumentMoney(amount, locale, currency, false);
  };

  const signedMoney = (
    amount: number | null | undefined,
    options: MoneyOptions
  ) => {
    if (typeof amount !== 'number' || amountsHidden || options.hidden) {
      return money(amount, options);
    }
    return `${amount < 0 ? '−' : '+'}${money(Math.abs(amount), options)}`;
  };

  // What a person types in a form stays readable while amounts are hidden.
  const typedMoney = (amount: number, currency: string) =>
    formatInstrumentMoney(amount, locale, currency, false);

  // Only when it is the same amount, so it can be compared with the figures.
  const amountInWords = (amount: number) => {
    const unit = [1e12, 1e9, 1e6].find((size) => amount >= size);
    return unit && amount % (unit / 1000) === 0 ? roundAmount(amount) : null;
  };

  const roundAmount = (amount: number) =>
    new Intl.NumberFormat(locale, {
      compactDisplay: 'long',
      maximumFractionDigits: 6,
      notation: 'compact',
    }).format(amount);

  // A bank writes "over 100 million"; the table stores 100,000,001.
  const tierName = (
    tier: Pick<RateTableTier, 'max_amount' | 'min_amount'>,
    write: (amount: number) => string = roundAmount
  ) => {
    const { max_amount: max, min_amount: min } = tier;
    const low =
      min % 10 === 1
        ? t('tiers.over', { amount: write(min - 1) })
        : t('tiers.from', { amount: write(min) });
    if (max === null) return min === 0 ? t('tiers.any') : low;
    const high =
      max % 10 === 9
        ? t('tiers.under', { amount: write(max + 1) })
        : t('tiers.up_to', { amount: write(max) });
    if (min === 0) return high;
    return `${low}, ${high.charAt(0).toLocaleLowerCase(locale)}${high.slice(1)}`;
  };

  return {
    amountInWords,
    amountsHidden,
    bankName: (product: InstrumentProduct | null | undefined) =>
      product?.issuer_name ?? t('units.unknown_bank'),
    certificates: (count: number) => t('units.certificates', { count }),
    day: (date: string | null | undefined, style?: DayStyle) =>
      formatDay(date, locale, style),
    locale,
    money,
    rate: (rateBp: number | null | undefined) => formatRate(rateBp, locale),
    signedMoney,
    t,
    tierName,
    typedMoney,
  };
}

export type InstrumentFormat = ReturnType<typeof useInstrumentFormat>;
