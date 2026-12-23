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
import { Switch } from '@tuturuuu/ui/switch';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { instrumentsUrl } from './api';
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
  const [reinvest, setReinvest] = useState(false);
  const [rollDay, setRollDay] = useState('184');
  const [rateOffset, setRateOffset] = useState('0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OptimiserResponse | null>(null);

  const visibleLots = lots.filter(
    (l) => l.status === 'holding' && !l.is_redacted
  );

  const money = (
    amount: number | null | undefined,
    masked = false,
    code = result?.currency
  ) =>
    formatInstrumentMoney(
      amount,
      locale,
      code ?? currency,
      globalHidden || masked
    );

  const rolloverMoney = (amount: number) =>
    money(
      amount,
      false,
      result?.lots.find((l) => l.lotId === result.rollover?.lotId)?.currency
    );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        horizon,
        alternative_rate: Number(altRate),
        reinvest,
      };
      if (reinvest) {
        payload.roll_day = Math.round(Number(rollDay) || 184);
        payload.rate_offset = Number(rateOffset) || 0;
      }
      if (cashNeedAmount.trim() && cashNeedDate.trim()) {
        payload.cash_need = {
          amount: Math.round(Number(cashNeedAmount)),
          date: cashNeedDate.trim(),
        };
      }
      if (rolloverLotId && rolloverLotId !== 'none') {
        payload.rollover_lot_id = rolloverLotId;
      }
      const res = await fetch(instrumentsUrl(wsId, 'optimise'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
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
                step={1}
                value={cashNeedAmount}
                onChange={(e) => setCashNeedAmount(e.target.value)}
                placeholder={t('optimiser.cash_need_placeholder', {
                  currency: result?.currency ?? currency,
                })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="opt-need-date">
                {t('optimiser.cash_need_date_label')}
              </Label>
              <Input
                id="opt-need-date"
                type="date"
                value={cashNeedDate}
                onChange={(e) => setCashNeedDate(e.target.value)}
                placeholder={t('optimiser.cash_need_date_placeholder')}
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
                    {t('optimiser.rollover_none')}
                  </SelectItem>
                  {visibleLots.map((lot) => (
                    <SelectItem key={lot.id} value={lot.id}>
                      {lot.purchase_date} · {lot.quantity}×
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <Label htmlFor="opt-reinvest">
                {t('optimiser.reinvest_toggle')}
              </Label>
              <Switch
                id="opt-reinvest"
                checked={reinvest}
                onCheckedChange={setReinvest}
              />
            </div>

            {reinvest && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="opt-roll-day">
                    {t('projection.roll_day_label')}
                  </Label>
                  <Input
                    id="opt-roll-day"
                    type="number"
                    min={1}
                    max={1830}
                    value={rollDay}
                    onChange={(e) => setRollDay(e.target.value)}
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
                    value={rateOffset}
                    onChange={(e) => setRateOffset(e.target.value)}
                    placeholder={t('projection.rate_offset_placeholder')}
                  />
                </div>
              </>
            )}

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

          {result.hasMixedCurrencies && (
            <Alert>
              <AlertDescription>
                {t('stats.mixed_currencies_hint')}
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
                    className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm"
                  >
                    <div className="flex items-center justify-between">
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
                              : (plan.error ?? '—')}
                        </div>
                      </div>
                      <div className="font-mono text-sm tabular-nums">
                        {plan.isRedacted
                          ? formatInstrumentMoney(null, locale, currency, true)
                          : money(
                              plan.bestSale?.terminalValue,
                              false,
                              plan.currency
                            )}
                      </div>
                    </div>

                    {!plan.isRedacted && plan.bestWithReinvest && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 text-xs">
                        <span className="text-muted-foreground">
                          {t('optimiser.best_with_reinvest', {
                            date: plan.bestWithReinvest.saleDate,
                            deltaDays: plan.bestWithReinvest.dateDeltaDays,
                          })}
                        </span>
                        <Badge
                          variant={
                            plan.bestWithReinvest.valueDelta >= 0
                              ? 'default'
                              : 'secondary'
                          }
                        >
                          {plan.bestWithReinvest.valueDelta >= 0 ? '+' : ''}
                          {money(
                            plan.bestWithReinvest.valueDelta,
                            false,
                            plan.currency
                          )}
                        </Badge>
                      </div>
                    )}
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

              {result.rolloverError && (
                <Alert>
                  <AlertDescription>
                    {t('optimiser.rollover_unavailable')}
                  </AlertDescription>
                </Alert>
              )}

              {result.rollover && (
                <Card>
                  <CardHeader>
                    <CardTitle>{t('optimiser.rollover_heading')}</CardTitle>
                    <CardDescription>
                      {t('optimiser.rollover_topup', {
                        amount: rolloverMoney(result.rollover.topUp),
                      })}
                      {' · '}
                      {t('optimiser.rollover_face_value')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span>
                        {t('optimiser.rollover_gain', { amount: '' })}
                      </span>
                      <Badge
                        variant={
                          result.rollover.gain >= 0 ? 'default' : 'secondary'
                        }
                      >
                        {rolloverMoney(result.rollover.gain)}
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
