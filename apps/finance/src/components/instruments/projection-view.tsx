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
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useCallback, useEffect, useState } from 'react';
import { instrumentsUrl } from './api';
import {
  ReturnVsCouponsChart,
  ScenariosChart,
  StackedReturnChart,
} from './projection-charts';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  ProjectionResponse,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';

interface ProjectionViewProps {
  wsId: string;
  currency: string;
  initialProjection?: ProjectionResponse | null;
  lots?: InstrumentLotRow[];
  products?: InstrumentProduct[];
}

export function ProjectionView({
  wsId,
  currency,
  initialProjection = null,
  lots = [],
  products = [],
}: ProjectionViewProps) {
  const {
    amountsHidden: globalHidden,
    bankName,
    certificates,
    day,
    locale,
    money: formatMoney,
    rate,
    t,
  } = useInstrumentFormat();

  const [reinvest, setReinvest] = useState(
    initialProjection?.settings.reinvest ?? true
  );
  const [rollDay, setRollDay] = useState(
    String(initialProjection?.settings.rollDay ?? 184)
  );
  const [rateOffset, setRateOffset] = useState(
    String(initialProjection?.settings.rateOffset ?? 0)
  );
  const [inflation, setInflation] = useState(
    String(initialProjection?.settings.inflation ?? 4)
  );
  const [horizonYears, setHorizonYears] = useState(
    String(initialProjection?.settings.horizonYears ?? 20)
  );
  const [showReal, setShowReal] = useState(false);

  const [data, setData] = useState<ProjectionResponse | null>(
    initialProjection
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchProjection = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        reinvest: reinvest ? '1' : '0',
        rollDay: rollDay.trim() || '184',
        rateOffset: rateOffset.trim() || '0',
        inflation: inflation.trim() || '4',
        horizonYears: horizonYears.trim() || '20',
      });
      const res = await fetch(
        instrumentsUrl(wsId, `projection?${params.toString()}`)
      );
      if (!res.ok) {
        setError(t('errors.load_failed'));
        return;
      }
      setData((await res.json()) as ProjectionResponse);
    } catch {
      setError(t('errors.load_failed'));
    } finally {
      setLoading(false);
    }
  }, [wsId, reinvest, rollDay, rateOffset, inflation, horizonYears, t]);

  useEffect(() => {
    if (!initialProjection) {
      void fetchProjection();
    }
  }, [initialProjection, fetchProjection]);

  const hideTotals = globalHidden || (data?.hasHiddenConfidentialLots ?? false);
  const totalsCurrency = data?.currency ?? currency;
  const money = (
    amount: number | null | undefined,
    forceHide = false,
    code = totalsCurrency
  ) => formatMoney(amount, { currency: code, hidden: forceHide });
  const lotName = (lotId: string) => {
    const lot = lots.find((item) => item.id === lotId);
    if (!lot) return t('units.unknown_bank');
    const bank = bankName(products.find((p) => p.id === lot.product_id));
    return `${bank}, ${day(lot.purchase_date)}, ${certificates(lot.quantity ?? 0)}`;
  };

  const purchaseName = (lotId: string, purchaseDate: string) => {
    const lot = lots.find((item) => item.id === lotId);
    if (!lot) return day(purchaseDate);
    const bank = bankName(products.find((p) => p.id === lot.product_id));
    return `${bank}, ${day(purchaseDate)}`;
  };

  const visibleLotIds = (data?.lots ?? [])
    .filter((l) => !l.isRedacted)
    .map((l) => l.lotId);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('projection.settings_title')}</CardTitle>
          <CardDescription>{t('projection.settings_note')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void fetchProjection();
            }}
            className="grid gap-4 md:grid-cols-3 lg:grid-cols-6"
          >
            <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <Label htmlFor="proj-reinvest">
                {t('projection.reinvest_label')}
              </Label>
              <Switch
                id="proj-reinvest"
                checked={reinvest}
                onCheckedChange={setReinvest}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="proj-roll-day">
                {t('projection.roll_day_label')}
              </Label>
              <Input
                id="proj-roll-day"
                type="number"
                min={1}
                max={1830}
                value={rollDay}
                onChange={(e) => setRollDay(e.target.value)}
                placeholder={t('projection.roll_day_placeholder')}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="proj-rate-offset">
                {t('projection.rate_offset_label')}
              </Label>
              <Input
                id="proj-rate-offset"
                type="number"
                step="0.5"
                min={-20}
                max={20}
                value={rateOffset}
                onChange={(e) => setRateOffset(e.target.value)}
                placeholder={t('projection.rate_offset_placeholder')}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="proj-inflation">
                {t('projection.inflation_label')}
              </Label>
              <Input
                id="proj-inflation"
                type="number"
                step="0.5"
                min={0}
                max={50}
                value={inflation}
                onChange={(e) => setInflation(e.target.value)}
                placeholder={t('projection.inflation_placeholder')}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="proj-horizon">
                {t('projection.horizon_label')}
              </Label>
              <Input
                id="proj-horizon"
                type="number"
                min={1}
                max={50}
                value={horizonYears}
                onChange={(e) => setHorizonYears(e.target.value)}
                placeholder={t('projection.horizon_placeholder')}
              />
            </div>

            <div className="flex items-end">
              <Button type="submit" disabled={loading} className="w-full">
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

      {data?.hasHiddenConfidentialLots && (
        <Alert>
          <AlertDescription>
            {t('holdings.hidden_confidential_notice')}
          </AlertDescription>
        </Alert>
      )}

      {data?.hasMixedCurrencies && (
        <Alert>
          <AlertDescription>
            {t('stats.mixed_currencies_hint')}
          </AlertDescription>
        </Alert>
      )}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t('overview.invested')}</CardDescription>
                <CardTitle className="text-lg tabular-nums">
                  {money(data.tiles?.principal, hideTotals)}
                </CardTitle>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t('overview.earned_so_far')}</CardDescription>
                <CardTitle className="text-lg tabular-nums">
                  {money(data.tiles?.returnToDate, hideTotals)}
                </CardTitle>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>
                  {t('overview.interest_received')}
                </CardDescription>
                <CardTitle className="text-lg tabular-nums">
                  {money(data.tiles?.couponsPaid, hideTotals)}
                </CardTitle>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t('overview.if_sold_today')}</CardDescription>
                <CardTitle className="text-lg tabular-nums">
                  {money(data.tiles?.saleValueToday, hideTotals)}
                </CardTitle>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>
                  {t('projection.next_rate_change')}
                </CardDescription>
                <CardTitle className="text-base">
                  {hideTotals || !data.tiles?.nextRateChange
                    ? '—'
                    : `${rate(data.tiles.nextRateChange.rateAfter)}, ${day(data.tiles.nextRateChange.date)}`}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          {!hideTotals && data.lotReturnSeries && (
            <StackedReturnChart
              asOf={data.asOf}
              lotIds={visibleLotIds}
              lotName={lotName}
              series={data.lotReturnSeries}
              locale={locale}
              currency={totalsCurrency}
              hidden={globalHidden}
            />
          )}

          {!hideTotals && data.returnVsCoupons && (
            <ReturnVsCouponsChart
              data={data.returnVsCoupons}
              locale={locale}
              currency={totalsCurrency}
              hidden={globalHidden}
            />
          )}

          <Card>
            <CardHeader>
              <CardTitle>{t('projection.per_lot_title')}</CardTitle>
              <CardDescription>
                {t('projection.per_lot_description')}
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('table.bought')}</TableHead>
                    <TableHead className="text-right">
                      {t('table.qty')}
                    </TableHead>
                    <TableHead className="text-right">
                      {t('table.days')}
                    </TableHead>
                    <TableHead className="text-right">
                      {t('table.rate')}
                    </TableHead>
                    <TableHead className="text-right">
                      {t('overview.earned_so_far')}
                    </TableHead>
                    <TableHead>{t('projection.plan_sale_col')}</TableHead>
                    <TableHead className="text-right">
                      {t('projection.plan_rate_col')}
                    </TableHead>
                    <TableHead className="text-right">
                      {t('projection.plan_return_col')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lots.map((row) => (
                    <TableRow key={row.lotId}>
                      <TableCell>
                        {purchaseName(row.lotId, row.purchaseDate)}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.isRedacted ? (
                          <Badge variant="secondary">
                            {t('holdings.confidential_badge')}
                          </Badge>
                        ) : (
                          <span className="tabular-nums">{row.quantity}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="tabular-nums">
                          {row.daysHeld ?? '—'}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="tabular-nums">
                          {rate(row.rateNow)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="tabular-nums">
                          {money(
                            row.returnToDate,
                            row.isRedacted,
                            row.currency ?? currency
                          )}
                        </span>
                      </TableCell>
                      <TableCell>{day(row.planSaleDate)}</TableCell>
                      <TableCell className="text-right">
                        <span className="tabular-nums">
                          {rate(row.planRate)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="tabular-nums">
                          {money(
                            row.planReturn,
                            row.isRedacted,
                            row.currency ?? currency
                          )}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {!hideTotals && data.chartsUnavailable && (
            <Alert>
              <AlertDescription>
                {t(`projection.charts_${data.chartsUnavailable}`)}
              </AlertDescription>
            </Alert>
          )}

          {!hideTotals && data.scenarios && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>{t('projection.scenarios_title')}</CardTitle>
                  <CardDescription>
                    {t('projection.scenarios_description')}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="proj-real-toggle">
                    {t('projection.inflation_adjusted_toggle')}
                  </Label>
                  <Switch
                    id="proj-real-toggle"
                    checked={showReal}
                    onCheckedChange={setShowReal}
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <ScenariosChart
                  scenarios={data.scenarios}
                  showReal={showReal}
                  reinvestEnabled={reinvest}
                  locale={locale}
                  currency={totalsCurrency}
                  hidden={globalHidden}
                />

                <div className="grid gap-3 md:grid-cols-3">
                  {(reinvest
                    ? data.scenarios.today.milestones
                    : data.scenarios.noReinvest.milestones
                  ).map((m) => (
                    <div key={m.years} className="space-y-1 border-t pt-3">
                      <p className="text-muted-foreground text-sm">
                        {t('projection.in_years', { years: m.years })},{' '}
                        {day(m.date)}
                      </p>
                      <p className="font-bold text-lg tabular-nums">
                        {money(showReal ? m.real : m.nominal)}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {t('projection.effective_rate', {
                          rate: (m.effectiveAnnualRate * 100).toFixed(2),
                        })}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {m.doublingYears !== null
                          ? t('projection.doubling_years', {
                              years: m.doublingYears.toFixed(1),
                            })
                          : t('projection.doubling_none')}
                      </p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
