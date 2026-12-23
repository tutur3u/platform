import { Plus, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { AmountInput } from './amount-input';
import { readAmount } from './amount-text';
import {
  draftTiers,
  firstDayOf,
  type LimitRule,
  MAX_LIMITS,
  MAX_PERIODS,
  type PeriodDraft,
  type RatesDraft,
  termInDays,
} from './first-rates';
import { useInstrumentFormat } from './use-instrument-format';

interface FieldsProps {
  currency: string;
  draft: RatesDraft;
  onChange: (change: Partial<RatesDraft>) => void;
}

const without = <T,>(list: T[], index: number) =>
  list.filter((_, at) => at !== index);

/** Where the rate depends on the amount. None means one rate for any amount. */
export function LimitFields({ currency, draft, onChange }: FieldsProps) {
  const { locale, t, typedMoney } = useInstrumentFormat();
  const { limitRule, limits, periods } = draft;
  const first = readAmount(limits[0] ?? '', locale).amount;
  const sample = first === null ? '…' : typedMoney(first, currency);

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="space-y-1">
        <h3 className="font-semibold text-sm">
          {t('first_rates.limits_heading')}
        </h3>
        <p className="text-muted-foreground text-sm">
          {t('first_rates.limits_hint')}
        </p>
      </div>
      {limits.map((limit, index) => (
        // The lines have no id of their own; their number is what they are.
        <div key={index} className="space-y-1">
          <Label htmlFor={`rates-limit-${index}`}>
            {t('first_rates.limit_label', { number: index + 1 })}
          </Label>
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <AmountInput
                id={`rates-limit-${index}`}
                currency={currency}
                value={limit}
                onChange={(text) =>
                  onChange({
                    limits: limits.map((old, at) =>
                      at === index ? text : old
                    ),
                  })
                }
                placeholder={t('first_rates.limit_placeholder')}
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('first_rates.remove_limit', { number: index + 1 })}
              onClick={() =>
                onChange({
                  limits: without(limits, index),
                  periods: periods.map((period) => ({
                    ...period,
                    rates: without(period.rates, index + 1),
                  })),
                })
              }
            >
              <X />
            </Button>
          </div>
        </div>
      ))}
      {limits.length > 0 && (
        <div className="space-y-2">
          <p id="rates-rule-label" className="font-medium text-sm">
            {t('first_rates.rule_label')}
          </p>
          <RadioGroup
            aria-labelledby="rates-rule-label"
            aria-required
            value={limitRule ?? ''}
            onValueChange={(rule) => onChange({ limitRule: rule as LimitRule })}
          >
            {(['from', 'over'] as const).map((rule) => (
              <div key={rule} className="flex items-center gap-2">
                <RadioGroupItem id={`rates-rule-${rule}`} value={rule} />
                <Label htmlFor={`rates-rule-${rule}`}>
                  {t(`tiers.${rule}`, { amount: sample })}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </div>
      )}
      {limits.length < MAX_LIMITS && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange({
              limits: [...limits, ''],
              periods: periods.map((period) => ({
                ...period,
                rates: [...period.rates, ''],
              })),
            })
          }
        >
          <Plus />
          {t('first_rates.add_limit')}
        </Button>
      )}
    </section>
  );
}

/** How long a certificate is held, with a rate for each group of amounts. */
export function PeriodFields({
  draft,
  onChange,
  termMonths,
}: Omit<FieldsProps, 'currency'> & { termMonths?: number }) {
  const { locale, t, tierName } = useInstrumentFormat();
  const { limits, periods } = draft;
  const tiers = draftTiers(draft, locale);
  const change = (index: number, next: Partial<PeriodDraft>) =>
    onChange({
      periods: periods.map((period, at) =>
        at === index ? { ...period, ...next } : period
      ),
    });
  const rateLabel = (tier: number) => {
    if (limits.length === 0) return t('first_rates.rate_label');
    return t('first_rates.rate_for', {
      tier: tiers
        ? tierName(tiers[tier]!)
        : t('first_rates.tier_number', { number: tier + 1 }),
    });
  };

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="space-y-1">
        <h3 className="font-semibold text-sm">
          {t('first_rates.periods_heading')}
        </h3>
        <p className="text-muted-foreground text-sm">
          {t('first_rates.periods_hint')}
        </p>
      </div>
      <div className="divide-y">
        {periods.map((period, index) => {
          const firstDay = firstDayOf(periods, index);
          const lastDayId = `rates-to-${index}`;
          const isLast = index === periods.length - 1;
          return (
            <fieldset key={index} className="space-y-3 py-3 first:pt-0">
              <legend className="sr-only">
                {t('first_rates.period', { number: index + 1 })}
              </legend>
              <div className="flex items-end justify-between gap-2">
                <div className="space-y-1">
                  <Label htmlFor={lastDayId}>
                    {firstDay === null
                      ? t('first_rates.day_range_open')
                      : t('first_rates.day_range', { day: firstDay })}
                  </Label>
                  <Input
                    id={lastDayId}
                    aria-describedby={isLast ? 'rates-end-hint' : undefined}
                    inputMode="numeric"
                    autoComplete="off"
                    value={period.to}
                    onChange={(e) => change(index, { to: e.target.value })}
                    placeholder={t('first_rates.last_day_placeholder')}
                  />
                </div>
                {periods.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('first_rates.remove_period', {
                      number: index + 1,
                    })}
                    onClick={() =>
                      onChange({ periods: without(periods, index) })
                    }
                  >
                    <X />
                  </Button>
                )}
              </div>
              {isLast && (
                <p
                  id="rates-end-hint"
                  className="text-muted-foreground text-xs"
                >
                  {t('first_rates.end_hint')}
                  {termMonths &&
                    ` ${t('first_rates.term', { days: termInDays(termMonths), months: termMonths })}`}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {period.rates.map((rate, tier) => (
                  <div key={tier} className="space-y-1">
                    <Label htmlFor={`rates-${index}-${tier}`}>
                      {rateLabel(tier)}
                    </Label>
                    <Input
                      id={`rates-${index}-${tier}`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={rate}
                      onChange={(e) =>
                        change(index, {
                          rates: period.rates.map((old, at) =>
                            at === tier ? e.target.value : old
                          ),
                        })
                      }
                      placeholder={t('first_rates.rate_placeholder')}
                    />
                  </div>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      {periods.length < MAX_PERIODS && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange({
              periods: [
                ...periods,
                { rates: Array(limits.length + 1).fill(''), to: '' },
              ],
            })
          }
        >
          <Plus />
          {t('first_rates.add_period')}
        </Button>
      )}
    </section>
  );
}
