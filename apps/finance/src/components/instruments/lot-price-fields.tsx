'use client';

import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useLocale, useTranslations } from 'next-intl';
import { formatAnnualRate, formatInstrumentMoney } from './format';
import { pricePerCertificate, tierName } from './lot-terms';
import type { InstrumentProduct, InstrumentRateTable } from './types';
import { parseWholeAmount } from './whole-amounts';

/** What was paid for the whole lot, and what that makes for one certificate. */
export function PricePaidField({
  product,
  quantity,
  value,
  onChange,
}: {
  product: InstrumentProduct | undefined;
  quantity: number;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const money = (amount: number) =>
    formatInstrumentMoney(amount, locale, product?.currency ?? 'VND', false);
  const total = parseWholeAmount(value);
  const each = total === null ? null : pricePerCertificate(total, quantity);

  function hint() {
    if (!product) return null;
    if (value.trim() === '') {
      return t('dialogs.price_paid_empty', {
        faceValue: money(product.face_value),
      });
    }
    if (total === null) return t('errors.whole_amount');
    if (each === null) return t('errors.price_paid_uneven');
    return t('dialogs.price_paid_each', {
      each: money(each),
      faceValue: money(product.face_value),
    });
  }

  return (
    <div className="space-y-1">
      <Label htmlFor="lot-price-paid">{t('dialogs.price_paid_label')}</Label>
      <Input
        id="lot-price-paid"
        type="number"
        min={1}
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('dialogs.price_paid_placeholder')}
        aria-describedby="lot-price-paid-hint"
      />
      <p
        id="lot-price-paid-hint"
        className="text-muted-foreground text-xs"
        role="status"
      >
        {hint()}
      </p>
    </div>
  );
}

/**
 * Asks which tier the bank applies. The calculated one is only a suggestion:
 * banks differ in what sets the tier, so its rates are shown for comparison.
 */
export function TierField({
  currency,
  suggested,
  table,
  value,
  onChange,
}: {
  currency: string;
  suggested: number | null;
  table: InstrumentRateTable;
  value: number | null;
  onChange: (tierIndex: number) => void;
}) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const money = (amount: number) =>
    formatInstrumentMoney(amount, locale, currency, false);
  const tiers = [...table.tiers].sort((a, b) => a.tier_index - b.tier_index);
  const shown = value ?? suggested;
  const rates = [...table.bands]
    .sort((a, b) => a.band_index - b.band_index)
    .map((band) => ({
      band,
      rate: table.cells.find(
        (cell) =>
          cell.band_index === band.band_index && cell.tier_index === shown
      )?.annual_rate,
    }));

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label htmlFor="lot-tier">{t('dialogs.tier_label')}</Label>
      <Select
        value={value === null ? '' : String(value)}
        onValueChange={(next) => onChange(Number(next))}
      >
        <SelectTrigger id="lot-tier">
          <SelectValue placeholder={t('dialogs.tier_placeholder')} />
        </SelectTrigger>
        <SelectContent>
          {tiers.map((tier) => (
            <SelectItem key={tier.tier_index} value={String(tier.tier_index)}>
              {tierName(tier.tier_index)} ·{' '}
              {tier.max_amount === null
                ? t('dialogs.tier_from', { from: money(tier.min_amount) })
                : t('dialogs.tier_range', {
                    from: money(tier.min_amount),
                    to: money(tier.max_amount),
                  })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {suggested !== null && (
        <p className="text-muted-foreground text-xs">
          {t('dialogs.tier_suggestion', { tier: tierName(suggested) })}
        </p>
      )}
      {shown !== null && (
        <div className="space-y-1 text-xs">
          <p className="font-medium">
            {t('dialogs.tier_rates', { tier: tierName(shown) })}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums">
            {rates.map(({ band, rate }) => (
              <li key={band.band_index}>
                {t('dialogs.tier_band_rate', {
                  from: band.min_days,
                  rate: formatAnnualRate(rate),
                  to: band.max_days,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {value !== null && value !== suggested && (
        <p className="text-muted-foreground text-xs" role="status">
          {t('dialogs.tier_differs')}
        </p>
      )}
    </div>
  );
}
