'use client';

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
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { formatInstrumentMoney, formatRateBp } from './format';
import { tierName } from './lot-terms';
import { usePayoffCurve } from './payoff-curve';
import type { InstrumentLotRow, LotValuationItem } from './types';
import type { VoidTarget } from './void-record-dialog';

interface LotDetailViewProps {
  wsId: string;
  lots: InstrumentLotRow[];
  selectedLotId: string | null;
  onSelectLot: (lotId: string) => void;
  valuation: LotValuationItem | null;
  currency: string;
  canManage: boolean;
  onVoid: (target: VoidTarget) => void;
}

export function LotDetailView({
  wsId,
  lots,
  selectedLotId,
  onSelectLot,
  valuation,
  currency,
  canManage,
  onVoid,
}: LotDetailViewProps) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const { isConfidential: globalHidden } = useFinanceConfidentialVisibility();

  const lot = lots.find((l) => l.id === selectedLotId) ?? lots[0] ?? null;
  const redacted = globalHidden || Boolean(lot?.is_redacted);
  const payoff = usePayoffCurve(wsId, lot, redacted);
  const curve = payoff.points;
  const maxDay = curve.length > 0 ? curve[curve.length - 1]!.day : 389;
  const [selectedDay, setSelectedDay] = useState<number>(
    valuation?.breakdown?.daysHeld ?? 184
  );

  const clampedDay = Math.max(1, Math.min(selectedDay, maxDay));
  const activePoint = useMemo(() => {
    if (curve.length === 0) return null;
    return curve.reduce((best, pt) =>
      Math.abs(pt.day - clampedDay) < Math.abs(best.day - clampedDay)
        ? pt
        : best
    );
  }, [curve, clampedDay]);

  const canVoid = canManage && !lot?.is_redacted;
  const money = (amount: number | null | undefined) =>
    formatInstrumentMoney(amount, locale, currency, redacted);

  const svgPaths = useMemo(() => {
    if (curve.length < 2 || redacted) return null;
    const width = 720;
    const height = 240;
    const padX = 24;
    const padY = 20;
    const principal = valuation?.breakdown?.principal ?? 0;
    const ys = curve.flatMap((p) => [p.tableReturn, p.proceeds - principal]);
    const minY = Math.min(0, ...ys);
    const maxY = Math.max(1, ...ys);
    const xOf = (day: number) =>
      padX + ((day - 1) / Math.max(1, maxDay - 1)) * (width - 2 * padX);
    const yOf = (val: number) =>
      height -
      padY -
      ((val - minY) / Math.max(1, maxY - minY)) * (height - 2 * padY);

    const returnLine = curve
      .map(
        (p, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${xOf(p.day).toFixed(1)} ${yOf(p.tableReturn).toFixed(1)}`
      )
      .join(' ');
    const cashLine = curve
      .map(
        (p, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${xOf(p.day).toFixed(1)} ${yOf(p.proceeds - principal).toFixed(1)}`
      )
      .join(' ');
    const todayX = valuation?.breakdown
      ? xOf(valuation.breakdown.daysHeld)
      : null;

    return { width, height, returnLine, cashLine, todayX, xOf };
  }, [curve, maxDay, redacted, valuation?.breakdown]);

  function missingCurveText() {
    if (lot?.is_redacted) return t('stats.hidden_totals_hint');
    if (globalHidden) return t('stats.hidden_amounts_hint');
    if (lot?.status !== 'holding') return t('lot_detail.not_held');
    if (payoff.tooLarge) return t('lot_detail.curve_too_large');
    return t('lot_detail.curve_unavailable');
  }

  if (!lot) {
    return (
      <Card>
        <CardContent className="py-8 text-center">
          <p className="text-muted-foreground text-sm">{t('holdings.empty')}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {lots.map((item) => (
          <Button
            key={item.id}
            size="sm"
            variant={item.id === lot.id ? 'default' : 'outline'}
            onClick={() => onSelectLot(item.id)}
          >
            {item.underlying_series ?? item.id.slice(0, 8)} ·{' '}
            {item.purchase_date}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{t('lot_detail.return_by_sell_date')}</CardTitle>
            <Badge variant="secondary">
              {t('lot_detail.band_applies_all_days')}
            </Badge>
            {/* A lot opened by a partial sale goes with that sale. */}
            {canVoid && lot.status === 'holding' && !lot.parent_lot_id && (
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                onClick={() =>
                  onVoid({
                    date: lot.purchase_date,
                    kind: 'lot',
                    lotId: lot.id,
                    recordId: lot.id,
                  })
                }
              >
                {t('void.lot_action')}
              </Button>
            )}
          </div>
          <CardDescription>
            {lot.underlying_series ?? lot.id.slice(0, 8)} · {lot.purchase_date}
          </CardDescription>
          <LotTerms lot={lot} money={money} redacted={redacted} />
        </CardHeader>
        <CardContent className="space-y-4">
          {svgPaths ? (
            <svg
              viewBox={`0 0 ${svgPaths.width} ${svgPaths.height}`}
              className="h-60 w-full"
              role="img"
              aria-label={t('lot_detail.return_by_sell_date')}
            >
              {svgPaths.todayX !== null && (
                <line
                  x1={svgPaths.todayX}
                  x2={svgPaths.todayX}
                  y1={16}
                  y2={svgPaths.height - 16}
                  stroke="currentColor"
                  strokeDasharray="4 4"
                  className="text-dynamic-blue"
                />
              )}
              <path
                d={svgPaths.returnLine}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                className="text-dynamic-orange"
              />
              <path
                d={svgPaths.cashLine}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray="6 3"
                className="text-dynamic-purple"
              />
            </svg>
          ) : !redacted && lot.status === 'holding' && payoff.isLoading ? (
            <LoadingRegion srLabel={t('lot_detail.curve_loading')}>
              <Skeleton className="h-60 w-full" />
            </LoadingRegion>
          ) : (
            <p className="py-8 text-center text-muted-foreground text-sm">
              {missingCurveText()}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-4 text-muted-foreground text-xs">
            <span className="text-dynamic-orange">
              {t('lot_detail.legend_table_return')}
            </span>
            <span className="text-dynamic-purple">
              {t('lot_detail.legend_cash_proceeds')}
            </span>
            <span className="text-dynamic-blue">
              {t('lot_detail.legend_today')}
            </span>
          </div>

          {!redacted && activePoint && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <Label htmlFor="cctg-sell-day">
                  {t('lot_detail.sell_on_day')}
                </Label>
                <Input
                  id="cctg-sell-day"
                  type="range"
                  min={1}
                  max={maxDay}
                  value={clampedDay}
                  onChange={(e) => setSelectedDay(Number(e.target.value))}
                  placeholder={t('lot_detail.sell_on_day')}
                  className="max-w-md"
                />
                <span className="font-mono text-sm tabular-nums">
                  {activePoint.day} ({activePoint.date}) ·{' '}
                  {formatRateBp(activePoint.rate)} ·{' '}
                  {money(activePoint.proceeds)}
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('lot_detail.rate_changes_ahead')}</CardTitle>
          </CardHeader>
          <CardContent>
            {!valuation?.rateChanges || valuation.rateChanges.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t('lot_detail.no_changes')}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('lot_detail.col_day')}</TableHead>
                    <TableHead>{t('lot_detail.col_date')}</TableHead>
                    <TableHead>{t('lot_detail.col_rate')}</TableHead>
                    <TableHead className="text-right">
                      {t('lot_detail.col_change')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {valuation.rateChanges.map((ch) => (
                    <TableRow key={ch.day}>
                      <TableCell>
                        <span className="font-mono">{ch.day}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-mono">{ch.date}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-mono">
                          {formatRateBp(ch.rateBefore)} →{' '}
                          {formatRateBp(ch.rateAfter)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge
                          variant={
                            ch.kind === 'drop' ? 'destructive' : 'secondary'
                          }
                        >
                          <span className="font-mono">
                            {money(ch.tableReturnAfter - ch.tableReturnBefore)}
                          </span>
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('lot_detail.cash_flows')}</CardTitle>
            <CardDescription>{t('lot_detail.cash_flows_sub')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {(lot.coupons ?? []).map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-lg border p-2.5 text-sm"
              >
                <div>
                  <span className="font-medium">{c.pay_date}</span> ·{' '}
                  <Badge variant="outline">
                    {t(`lot_detail.status_${c.status}`)}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums">
                    {money(c.amount)}
                  </span>
                  {canVoid && c.status === 'received' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onVoid({
                          date: c.pay_date,
                          kind: 'coupon',
                          lotId: c.lot_id,
                          recordId: c.id,
                        })
                      }
                    >
                      {t('void.coupon_action')}
                    </Button>
                  )}
                </div>
              </div>
            ))}
            {(lot.disposals ?? []).map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-lg border p-2.5 text-sm"
              >
                <div>
                  <span className="font-medium">{d.disposal_date}</span> ·{' '}
                  <Badge variant="outline">
                    {t(
                      d.status === 'void'
                        ? 'lot_detail.status_void'
                        : 'lot_detail.status_sold'
                    )}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums">
                    {money(d.proceeds)}
                  </span>
                  {canVoid && d.status === 'settled' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onVoid({
                          date: d.disposal_date,
                          kind: 'disposal',
                          lotId: d.lot_id,
                          recordId: d.id,
                        })
                      }
                    >
                      {t('void.disposal_action')}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** What the lot cost, its face value, and the tier with how it was set. */
function LotTerms({
  lot,
  money,
  redacted,
}: {
  lot: InstrumentLotRow;
  money: (amount: number | null | undefined) => string;
  redacted: boolean;
}) {
  const t = useTranslations('finance-instruments');
  if (lot.quantity === null || lot.face_value === null) return null;
  const each = lot.price_per_certificate ?? lot.face_value;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span>
        {t('lot_detail.price_paid', { amount: money(each * lot.quantity) })}
      </span>
      <span className="text-muted-foreground">
        {t('lot_detail.price_each', {
          each: money(each),
          faceValue: money(lot.face_value),
        })}
      </span>
      {!redacted && lot.tier_index !== null && (
        <span className="text-muted-foreground">
          {t('lot_detail.tier', { tier: tierName(lot.tier_index) })}
        </span>
      )}
      {!redacted && lot.tier_is_manual && (
        <Badge variant="outline">{t('lot_detail.tier_is_manual')}</Badge>
      )}
    </div>
  );
}
