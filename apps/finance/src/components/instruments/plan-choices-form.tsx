'use client';

import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import { AmountInput } from './amount-input';
import { readAmount } from './amount-text';
import { FormError } from './form-error';
import type { InstrumentLotRow, InstrumentProduct } from './types';
import { useInstrumentFormat } from './use-instrument-format';

export interface PlanChoices {
  alternativeRate: string;
  /** As written in the box. */
  cashAmount: string;
  cashDate: string;
  horizon: string;
  rateOffset: string;
  reinvest: boolean;
  rollDay: string;
  rolloverLotId: string;
}

const NO_LOT = 'none';

export function PlanChoicesForm({
  choices,
  currency,
  isBusy,
  lots,
  onChange,
  onSubmit,
  products,
}: {
  choices: PlanChoices;
  currency: string;
  isBusy: boolean;
  lots: InstrumentLotRow[];
  onChange: (choices: PlanChoices) => void;
  onSubmit: () => void;
  products: InstrumentProduct[];
}) {
  const { bankName, certificates, day, locale, t } = useInstrumentFormat();
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<PlanChoices>) =>
    onChange({ ...choices, ...change });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const { problem } = readAmount(choices.cashAmount, locale);
        setError(problem && t(`amounts.${problem}`));
        if (!problem) onSubmit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="opt-horizon">{t('plan.compare_on')}</Label>
        <Input
          id="opt-horizon"
          type="date"
          required
          value={choices.horizon}
          onChange={(e) => set({ horizon: e.target.value })}
          placeholder={t('optimiser.horizon_placeholder')}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="opt-alt-rate">{t('plan.elsewhere_field')}</Label>
        <Input
          id="opt-alt-rate"
          type="number"
          step="0.1"
          min={0}
          max={50}
          value={choices.alternativeRate}
          onChange={(e) => set({ alternativeRate: e.target.value })}
          placeholder={t('optimiser.alt_yield_placeholder')}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="opt-cash-need">{t('plan.cash_needed')}</Label>
          <AmountInput
            id="opt-cash-need"
            currency={currency}
            value={choices.cashAmount}
            onChange={(cashAmount) => set({ cashAmount })}
            placeholder={t('optimiser.cash_need_placeholder', { currency })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="opt-need-date">
            {t('optimiser.cash_need_date_label')}
          </Label>
          <Input
            id="opt-need-date"
            type="date"
            required={Boolean(choices.cashAmount.trim())}
            value={choices.cashDate}
            onChange={(e) => set({ cashDate: e.target.value })}
            placeholder={t('optimiser.cash_need_date_placeholder')}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="opt-rollover">
          {t('optimiser.rollover_lot_label')}
        </Label>
        <Select
          value={choices.rolloverLotId}
          onValueChange={(value) =>
            set({ rolloverLotId: value === NO_LOT ? '' : value })
          }
        >
          <SelectTrigger id="opt-rollover" className="w-full">
            <SelectValue
              placeholder={t('optimiser.rollover_lot_placeholder')}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_LOT}>
              {t('optimiser.rollover_none')}
            </SelectItem>
            {lots.map((lot) => (
              <SelectItem key={lot.id} value={lot.id}>
                {bankName(products.find((p) => p.id === lot.product_id))},{' '}
                {day(lot.purchase_date)}, {certificates(lot.quantity ?? 0)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-3 border-t pt-4">
        <Label htmlFor="opt-reinvest">{t('plan.buy_again')}</Label>
        <Switch
          id="opt-reinvest"
          checked={choices.reinvest}
          onCheckedChange={(reinvest) => set({ reinvest })}
        />
      </div>
      {choices.reinvest && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="opt-roll-day">
              {t('projection.roll_day_label')}
            </Label>
            <Input
              id="opt-roll-day"
              type="number"
              min={1}
              max={1830}
              value={choices.rollDay}
              onChange={(e) => set({ rollDay: e.target.value })}
              placeholder={t('projection.roll_day_placeholder')}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="opt-rate-offset">
              {t('projection.rate_offset_label')}
            </Label>
            <Input
              id="opt-rate-offset"
              type="number"
              step="0.5"
              min={-20}
              max={20}
              value={choices.rateOffset}
              onChange={(e) => set({ rateOffset: e.target.value })}
              placeholder={t('projection.rate_offset_placeholder')}
            />
          </div>
        </div>
      )}
      <FormError message={error} />
      <Button type="submit" disabled={isBusy} className="w-full">
        {t('actions.recalculate')}
      </Button>
    </form>
  );
}
