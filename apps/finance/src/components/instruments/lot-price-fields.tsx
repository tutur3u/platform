'use client';

import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { cn } from '@tuturuuu/utils/format';
import { AmountInput } from './amount-input';
import { pricePerCertificate } from './lot-terms';
import type { InstrumentProduct, InstrumentRateTable } from './types';
import { useInstrumentFormat } from './use-instrument-format';
import { parseWholeAmount } from './whole-amounts';

/** What was paid for the whole purchase, and what that makes for each. */
export function PricePaidField({
  product,
  quantity,
  value,
  onChange,
}: {
  product: InstrumentProduct | undefined;
  quantity: number;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  const { t, typedMoney } = useInstrumentFormat();
  const currency = product?.currency ?? 'VND';
  const total = parseWholeAmount(value);
  const each = total === null ? null : pricePerCertificate(total, quantity);
  const refused = value !== undefined && each === null;

  function hint() {
    if (!product) return null;
    const faceValue = typedMoney(product.face_value, currency);
    if (value === undefined)
      return t('dialogs.price_paid_empty', { faceValue });
    if (!total) return t('errors.whole_amount');
    if (each === null) return t('errors.price_paid_uneven');
    return t('dialogs.price_paid_each', {
      each: typedMoney(each, currency),
      faceValue,
    });
  }

  return (
    <div className="space-y-1">
      <Label htmlFor="lot-price-paid">{t('dialogs.price_paid_label')}</Label>
      <AmountInput
        id="lot-price-paid"
        currency={currency}
        // Decimals are refused, so they must stay visible in the box.
        maximumFractionDigits={2}
        value={value}
        onChange={onChange}
        placeholder={t('dialogs.price_paid_placeholder')}
        aria-describedby="lot-price-paid-hint"
        aria-invalid={refused || undefined}
      />
      <p
        id="lot-price-paid-hint"
        className={cn(
          'text-xs',
          refused ? 'text-destructive' : 'text-muted-foreground'
        )}
        role="status"
      >
        {hint()}
      </p>
    </div>
  );
}

/**
 * Asks which tier the bank's screen shows. Banks differ in what sets the tier,
 * so none is suggested: every tier is listed with its rates to compare.
 */
export function TierField({
  table,
  value,
  onChange,
}: {
  table: InstrumentRateTable;
  value: number | null;
  onChange: (tierIndex: number) => void;
}) {
  const { rate, t, tierName } = useInstrumentFormat();
  const tiers = [...table.tiers].sort((a, b) => a.tier_index - b.tier_index);
  const bands = [...table.bands].sort((a, b) => a.band_index - b.band_index);
  const rateOf = (bandIndex: number, tierIndex: number) => {
    const cell = table.cells.find(
      (c) => c.band_index === bandIndex && c.tier_index === tierIndex
    );
    return rate(cell && Math.round(cell.annual_rate * 100));
  };

  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-sm">{t('dialogs.tier_label')}</legend>
      <p className="text-muted-foreground text-xs">{t('dialogs.tier_hint')}</p>
      <RadioGroup
        aria-label={t('dialogs.tier_label')}
        className="gap-0"
        value={value === null ? '' : String(value)}
        onValueChange={(next) => onChange(Number(next))}
      >
        {tiers.map((tier) => (
          <label
            key={tier.tier_index}
            htmlFor={`lot-tier-${tier.tier_index}`}
            className="flex cursor-pointer items-start gap-3 border-x border-t px-3 py-2.5 text-sm leading-none first:rounded-t-lg last:rounded-b-lg last:border-b"
          >
            <RadioGroupItem
              id={`lot-tier-${tier.tier_index}`}
              value={String(tier.tier_index)}
            />
            <span className="min-w-0 flex-1 space-y-1.5">
              <span className="block font-medium">{tierName(tier)}</span>
              <span className="flex flex-wrap gap-x-3 gap-y-1 font-normal text-muted-foreground text-xs tabular-nums">
                {bands.map((band) => (
                  <span key={band.band_index}>
                    {t('dialogs.tier_band_rate', {
                      from: band.min_days,
                      rate: rateOf(band.band_index, tier.tier_index),
                      to: band.max_days,
                    })}
                  </span>
                ))}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}
