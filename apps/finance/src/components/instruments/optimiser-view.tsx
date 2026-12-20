'use client';

import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import { useFinanceConfidentialVisibility } from '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility';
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
import { useState } from 'react';
import { formatInstrumentMoney } from './format';
import type { InstrumentLotRow, OptimiserResponse } from './types';

interface OptimiserViewProps {
  wsId: string;
  lots: InstrumentLotRow[];
  currency: string;
}

export function OptimiserView({ wsId, lots, currency }: OptimiserViewProps) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const { isConfidential: globalHidden } = useFinanceConfidentialVisibility();

  const [altRate, setAltRate] = useState('5.0');
  const [horizon, setHorizon] = useState('2027-12-31');
  const [cashNeedAmount, setCashNeedAmount] = useState('');
  const [cashNeedDate, setCashNeedDate] = useState('');
  const [rolloverLotId, setRolloverLotId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OptimiserResponse | null>(null);

  const visibleLots = lots.filter(
    (l) => l.status === 'holding' && !l.is_redacted
  );

  const money = (amount: number | null | undefined, masked = false) =>
    formatInstrumentMoney(amount, locale, currency, globalHidden || masked);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        horizon,
        alternative_rate: Number(altRate),
      };
      if (cashNeedAmount.trim() && cashNeedDate.trim()) {
        payload.cash_need = {
          amount: Math.round(Number(cashNeedAmount)),
          date: cashNeedDate.trim(),
        };
      }
      if (rolloverLotId && rolloverLotId !== 'none') {
        payload.rollover_lot_id = rolloverLotId;
      }
      const res = await fetch(
        `/api/v1/workspaces/${wsId}/finance/instruments/optimise`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data?.message ?? t('errors.action_failed'));
      } else {
        setResult(data as OptimiserResponse);
      }
    } catch {
      setError(t('errors.action_failed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <form
            onSubmit={handleSubmit}
            className="grid gap-4 md:grid-cols-2 lg:grid-cols-5"
          >
            <div className="space-y-1.5">
              <Label htmlFor="opt-alt-rate">
                {t('optimiser.alt_yield_label')}
              </Label>
              <Input
                id="opt-alt-rate"
                type="number"
                step="0.1"
                min={0}
                max={50}
                value={altRate}
                onChange={(e) => setAltRate(e.target.value)}
                placeholder={t('optimiser.alt_yield_placeholder')}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="opt-horizon">
                {t('optimiser.horizon_label')}
              </Label>
              <Input
                id="opt-horizon"
                type="date"
                value={horizon}
                onChange={(e) => setHorizon(e.target.value)}
                placeholder={t('optimiser.horizon_placeholder')}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="opt-cash-need">
                {t('optimiser.cash_need_label')}
              </Label>
              <Input
                id="opt-cash-need"
                type="number"
                min={0}
                step={1_000_000}
                value={cashNeedAmount}
                onChange={(e) => setCashNeedAmount(e.target.value)}
                placeholder={t('optimiser.cash_need_placeholder')}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="opt-need-date">
                {t('optimiser.need_date_label')}
              </Label>
              <Input
                id="opt-need-date"
                type="date"
                value={cashNeedDate}
                onChange={(e) => setCashNeedDate(e.target.value)}
                placeholder={t('optimiser.need_date_placeholder')}
              />
            </div>

            <div className="space-y-1.5">
              <Label>{t('optimiser.rollover_lot_label')}</Label>
              <Select value={rolloverLotId} onValueChange={setRolloverLotId}>
                <SelectTrigger>
                  <SelectValue
                    placeholder={t('optimiser.rollover_lot_placeholder')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {t('optimiser.rollover_lot_placeholder')}
                  </SelectItem>
                  {visibleLots.map((lot) => (
                    <SelectItem key={lot.id} value={lot.id}>
                      {lot.underlying_series ?? lot.id.slice(0, 8)} (
                      {lot.purchase_date})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-2 lg:col-span-5 flex justify-end">
              <Button type="submit" disabled={loading}>
                {t('actions.recalculate')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && (
        <div className="space-y-4">
          {result.hasHiddenConfidentialLots && (
            <Alert>
              <AlertDescription>
                {t('optimiser.incomplete_confidential')}
              </AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t('optimiser.recommended_plan')}</CardTitle>
                <CardDescription>
                  {result.from} → {result.horizon} · {result.alternativeRate}%
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {result.lots.map((plan) => (
                  <div
                    key={plan.lotId}
                    className="flex items-center justify-between rounded-lg bg-muted/50 p-3 text-sm"
                  >
                    <div>
                      <div className="font-medium">
                        {plan.lotId.slice(0, 8)}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {plan.isRedacted
                          ? t('holdings.confidential_badge')
                          : plan.bestSale
                            ? t('optimiser.best_date', {
                                date: plan.bestSale.saleDate,
                                days: plan.bestSale.daysHeld,
                              })
                            : plan.error ?? '—'}
                      </div>
                    </div>
                    <div className="font-mono text-sm tabular-nums">
                      {plan.isRedacted
                        ? formatInstrumentMoney(null, locale, currency, true)
                        : money(plan.bestSale?.terminalValue)}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <div className="space-y-4">
              {result.cashNeed && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('optimiser.cash_need_heading')}</CardTitle>
                    <CardDescription>
                      {t('optimiser.shortfall', {
                        amount: money(
                          result.cashNeed.shortfall,
                          result.cashNeed.incompleteDueToConfidentialLots ||
                            result.cashNeed.shortfall === null
                        ),
                      })}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {result.cashNeed.options.map((opt) => (
                      <div
                        key={opt.lotId}
                        className="flex items-center justify-between rounded-lg border p-2.5 text-sm"
                      >
                        <div>
                          {opt.lotId.slice(0, 8)} · {opt.quantity}×
                        </div>
                        <div className="font-mono tabular-nums">
                          {money(opt.proceeds)}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              {result.rollover && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('optimiser.rollover_heading')}</CardTitle>
                    <CardDescription>
                      {t('optimiser.rollover_topup', {
                        amount: money(result.rollover.topUp),
                      })}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span>{t('optimiser.rollover_gain', { amount: '' })}</span>
                      <Badge
                        variant={
                          result.rollover.gain >= 0 ? 'default' : 'secondary'
                        }
                      >
                        {money(result.rollover.gain)}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
