'use client';

import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useEffect, useRef, useState } from 'react';
import {
  type DraftProblem,
  draftTiers,
  endsEarly,
  hasFallingRate,
  MAX_DAYS,
  MAX_RATE,
  type NewRateTable,
  type RatesDraft,
  readRates,
  termInDays,
} from './first-rates';
import { LimitFields, PeriodFields } from './first-rates-fields';
import { FormError } from './form-error';
import { InstrumentDialog } from './instrument-dialog';
import type { InstrumentProduct } from './types';
import { useEntryForm } from './use-entry-form';
import { useInstrumentFormat } from './use-instrument-format';

interface FirstRatesProps {
  /** After the rates were saved and the list was read again. */
  onDone: () => void;
  onOpenChange: (open: boolean) => void;
  onSaved: () => Promise<void>;
  /** The product that has no rates yet. None keeps the form closed. */
  product: InstrumentProduct | null;
  wsId: string;
}

/** The first rates of a product, copied from the bank's sheet. */
export function FirstRatesDialog({ product, ...form }: FirstRatesProps) {
  const { t } = useInstrumentFormat();
  if (!product) return null;
  return (
    <InstrumentDialog
      open
      onOpenChange={form.onOpenChange}
      title={t('first_rates.title', { product: product.product_name })}
      description={t('first_rates.intro')}
      className="sm:max-w-2xl"
    >
      <FirstRatesForm key={product.id} product={product} {...form} />
    </InstrumentDialog>
  );
}

function FirstRatesForm({
  onDone,
  onOpenChange,
  onSaved,
  product,
  wsId,
}: FirstRatesProps & { product: InstrumentProduct }) {
  const { locale, t, tierName } = useInstrumentFormat();
  const currency = product.currency ?? 'VND';
  const [draft, setDraft] = useState<RatesDraft>({
    from: '',
    limitRule: null,
    limits: [],
    periods: [{ rates: [''], to: '' }],
  });
  const [table, setTable] = useState<NewRateTable | null>(null);
  const { error, save, setError, submitting } = useEntryForm({
    onClose: () => onOpenChange(false),
    onSaved,
    path: 'rate-tables',
    wsId,
  });
  const change = (next: Partial<RatesDraft>) =>
    setDraft((old) => ({ ...old, ...next }));

  function reason(problem: DraftProblem) {
    if (problem.kind === 'amount') return t(`amounts.${problem.amount}`);
    if (problem.kind === 'start' || problem.kind === 'rule') {
      return t(`first_rates.problems.${problem.kind}`);
    }
    const { firstDay = 1, kind, number, tier } = problem;
    const group = draftTiers(draft, locale)?.[tier ?? 0];
    return t(`first_rates.problems.${kind}`, {
      day: firstDay,
      max: kind === 'rate_limit' ? MAX_RATE : MAX_DAYS,
      number,
      tier: group ? tierName(group) : '',
    });
  }

  if (table) {
    return (
      <RatesReview
        currency={currency}
        error={error}
        isBusy={submitting}
        onBack={() => {
          setError(null);
          setTable(null);
        }}
        onSave={async () => {
          const isSaved = await save({
            product_id: product.id,
            source: 'manual',
            status: 'active',
            ...table,
          });
          if (isSaved) onDone();
        }}
        table={table}
        termMonths={product.underlying_term_months}
      />
    );
  }

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const read = readRates(draft, locale);
        setError(read.problem && reason(read.problem));
        setTable(read.table);
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="rates-from">{t('first_rates.start_label')}</Label>
        <Input
          id="rates-from"
          type="date"
          aria-describedby="rates-from-hint"
          value={draft.from}
          onChange={(e) => change({ from: e.target.value })}
          placeholder={t('first_rates.start_placeholder')}
        />
        <p id="rates-from-hint" className="text-muted-foreground text-xs">
          {t('first_rates.start_hint')}
        </p>
      </div>
      <LimitFields currency={currency} draft={draft} onChange={change} />
      <PeriodFields
        draft={draft}
        onChange={change}
        termMonths={product.underlying_term_months}
      />
      <FormError message={error} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
        >
          {t('actions.cancel')}
        </Button>
        <Button type="submit">{t('first_rates.check')}</Button>
      </DialogFooter>
    </form>
  );
}

/** Everything that will be saved, in words, because it cannot be deleted. */
function RatesReview({
  currency,
  error,
  isBusy,
  onBack,
  onSave,
  table,
  termMonths,
}: {
  currency: string;
  error: string | null;
  isBusy: boolean;
  onBack: () => void;
  onSave: () => Promise<void>;
  table: NewRateTable;
  termMonths?: number;
}) {
  const { day, rate, t, tierName, typedMoney } = useInstrumentFormat();
  const lastDay = table.bands.at(-1)!.max_days;
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that led here is gone, so the reader starts at the heading.
  useEffect(() => heading.current?.focus(), []);

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <div className="space-y-1">
        <h3
          ref={heading}
          tabIndex={-1}
          className="font-semibold text-base outline-none"
        >
          {t('first_rates.review_heading')}
        </h3>
        <p className="text-muted-foreground text-sm">
          {t('first_rates.review_hint')}
        </p>
      </div>
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {t('first_rates.review_start', { date: day(table.effective_from) })}
        </p>
        <p>{t('first_rates.review_end', { day: lastDay })}</p>
      </div>
      {termMonths && endsEarly(table, termMonths) && (
        <Alert>
          <AlertDescription>
            {t('first_rates.term', {
              days: termInDays(termMonths),
              months: termMonths,
            })}{' '}
            {t('first_rates.ends_early', { day: lastDay })}
          </AlertDescription>
        </Alert>
      )}
      {table.tiers.map((tier, tierIndex) => (
        <section key={tier.min_amount} className="space-y-1 border-t pt-3">
          <h4 className="font-semibold text-sm">
            {tierName(tier, (amount) => typedMoney(amount, currency))}
          </h4>
          <ul className="space-y-1 text-sm tabular-nums">
            {table.cells
              .filter((cell) => cell.tier_index === tierIndex)
              .map((cell) => {
                const band = table.bands[cell.band_index]!;
                return (
                  <li key={cell.band_index}>
                    {t('first_rates.review_line', {
                      from: band.min_days,
                      rate: rate(Math.round(cell.annual_rate * 100)),
                      to: band.max_days,
                    })}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      {hasFallingRate(table) && (
        <Alert>
          <AlertDescription>
            {t('rate_tables.falling_rate_warning')}
          </AlertDescription>
        </Alert>
      )}
      <FormError message={error} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={isBusy}
          onClick={onBack}
        >
          {t('first_rates.back')}
        </Button>
        <Button type="submit" disabled={isBusy}>
          {t('first_rates.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
