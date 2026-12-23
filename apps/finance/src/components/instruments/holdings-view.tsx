'use client';

import { addDays } from '@tuturuuu/finance-core/instruments';
import { AlertTriangle, Check, ShieldAlert, X } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstrumentMoney, formatRateBp, lotCurrency } from './format';
import type {
  InstrumentCoupon,
  InstrumentLotRow,
  PortfolioResponse,
  ValuationResponse,
} from './types';

interface HoldingsViewProps {
  portfolio: PortfolioResponse;
  valuation: ValuationResponse | null;
  currency: string;
  canManage: boolean;
  onSelectLot: (lotId: string) => void;
  onOpenSell: (lot: InstrumentLotRow) => void;
  onOpenCoupon: (lot: InstrumentLotRow) => void;
  onResolveCouponReview: (
    lotId: string,
    couponId: string,
    decision: 'confirm_received' | 'dismiss'
  ) => Promise<void>;
}

export function HoldingsView({
  portfolio,
  valuation,
  currency,
  canManage,
  onSelectLot,
  onOpenSell,
  onOpenCoupon,
  onResolveCouponReview,
}: HoldingsViewProps) {
  const t = useTranslations('finance-instruments');
  const locale = useLocale();
  const { isConfidential: globalHidden } = useFinanceConfidentialVisibility();

  const valByLotId = new Map(
    (valuation?.lots ?? []).map((item) => [item.lotId, item])
  );
  const holdingLots = portfolio.lots.filter((l) => l.status === 'holding');

  const pendingReviews: Array<{
    lot: InstrumentLotRow;
    coupon: InstrumentCoupon;
  }> = [];
  for (const lot of holdingLots) {
    for (const c of lot.coupons ?? []) {
      if (c.status === 'needs_review') {
        pendingReviews.push({ lot, coupon: c });
      }
    }
  }

  // A change is dated on the first day of the new rate, so the last day at the
  // old rate is the day before.
  const lastDayBefore = (date: string) => addDays(date, -1);

  // Find the nearest rate drop across visible non-redacted lots
  const upcomingChanges = (valuation?.lots ?? [])
    .filter((v) => !v.isRedacted && v.rateChanges && v.rateChanges.length > 0)
    .map((v) => ({
      lotId: v.lotId,
      change: v.rateChanges![0]!,
    }))
    .sort((a, b) => a.change.date.localeCompare(b.change.date));

  const nextDrop =
    upcomingChanges.find((u) => u.change.kind === 'drop') ?? null;
  const totalsHidden =
    globalHidden ||
    Boolean(valuation?.hasHiddenConfidentialLots) ||
    valuation?.totals === null;

  const hasConfidentialLot = holdingLots.some((l) => l.is_confidential);

  const totalsHint = valuation?.hasMixedCurrencies
    ? t('stats.mixed_currencies_hint')
    : globalHidden && !valuation?.hasHiddenConfidentialLots
      ? t('stats.hidden_amounts_hint')
      : t('stats.hidden_totals_hint');
  const money = (
    amount: number | null | undefined,
    redacted = false,
    code = valuation?.currency ?? currency
  ) => formatInstrumentMoney(amount, locale, code, globalHidden || redacted);
  const lotMoney = (lot: InstrumentLotRow, amount: number | null | undefined) =>
    money(
      amount,
      lot.is_redacted,
      lotCurrency(lot, portfolio.products, currency)
    );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>
              {nextDrop
                ? t('stats.last_day_at', {
                    rate: formatRateBp(nextDrop.change.rateBefore),
                  })
                : t('stats.next_drop')}
            </CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {nextDrop
                ? lastDayBefore(nextDrop.change.date)
                : t('stats.no_urgent_drop')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground text-xs">
              {nextDrop
                ? `${formatRateBp(nextDrop.change.rateBefore)} → ${formatRateBp(nextDrop.change.rateAfter)}`
                : t('holdings.coming_up_sub')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t('stats.if_sold_today')}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {money(valuation?.totals?.proceeds, totalsHidden)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground text-xs">
              {totalsHidden
                ? totalsHint
                : t('stats.coupons_already_paid', {
                    amount: money(valuation?.totals?.couponsPaid, false),
                  })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t('stats.return_earned')}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {money(valuation?.totals?.tableReturn, totalsHidden)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground text-xs">
              {totalsHidden ? totalsHint : (valuation?.asOf ?? '')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t('stats.principal')}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {money(valuation?.totals?.principal, totalsHidden)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground text-xs">
              {t('stats.active_lots_count', { count: holdingLots.length })}
            </p>
          </CardContent>
        </Card>
      </div>

      {hasConfidentialLot && (
        <Alert>
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle>{t('holdings.confidential_badge')}</AlertTitle>
          <AlertDescription>
            {t('holdings.wallet_balance_notice')}
          </AlertDescription>
        </Alert>
      )}

      {pendingReviews.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-dynamic-yellow" />
                {t('holdings.review_queue_title')}
              </span>
            </CardTitle>
            <CardDescription>{t('holdings.review_queue_sub')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingReviews.map(({ lot, coupon }) => (
              <div
                key={coupon.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
              >
                <div className="space-y-0.5 text-sm">
                  <div className="font-medium">
                    {lot.underlying_series ?? lot.id.slice(0, 8)} ·{' '}
                    {coupon.pay_date}
                  </div>
                  <div className="font-mono text-muted-foreground text-xs">
                    {lotMoney(lot, coupon.amount)}
                  </div>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() =>
                        void onResolveCouponReview(
                          lot.id,
                          coupon.id,
                          'confirm_received'
                        )
                      }
                    >
                      <Check className="mr-1 h-3.5 w-3.5" />
                      {t('actions.confirm_received')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void onResolveCouponReview(lot.id, coupon.id, 'dismiss')
                      }
                    >
                      <X className="mr-1 h-3.5 w-3.5" />
                      {t('actions.dismiss')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('holdings.heading')}</CardTitle>
            <CardDescription>{t('holdings.formula_note')}</CardDescription>
          </CardHeader>
          <CardContent>
            {holdingLots.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground text-sm">
                {t('holdings.empty')}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('holdings.col_lot')}</TableHead>
                    <TableHead>{t('holdings.col_held')}</TableHead>
                    <TableHead>{t('holdings.col_rate')}</TableHead>
                    <TableHead className="text-right">
                      {t('holdings.col_value_today')}
                    </TableHead>
                    <TableHead>{t('holdings.col_next_change')}</TableHead>
                    <TableHead className="text-right">
                      {t('holdings.col_actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {holdingLots.map((lot) => {
                    const val = valByLotId.get(lot.id);
                    const nextChange = val?.rateChanges?.[0] ?? null;
                    return (
                      <TableRow
                        key={lot.id}
                        className="cursor-pointer"
                        onClick={() => onSelectLot(lot.id)}
                      >
                        <TableCell>
                          <div className="flex items-center gap-2 font-medium">
                            <span>
                              {lot.underlying_series ?? lot.id.slice(0, 8)}
                            </span>
                            {lot.is_confidential && (
                              <Badge variant="secondary">
                                {t('holdings.confidential_badge')}
                              </Badge>
                            )}
                          </div>
                          <div className="text-muted-foreground text-xs">
                            {lot.purchase_date}
                            {!lot.is_redacted && lot.quantity !== null
                              ? ` · ${lot.quantity} ×`
                              : ''}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-sm tabular-nums">
                            {val?.breakdown
                              ? t('holdings.days_held', {
                                  days: val.breakdown.daysHeld,
                                })
                              : '—'}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-sm tabular-nums">
                            {val?.breakdown
                              ? formatRateBp(val.breakdown.rate)
                              : '—'}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="font-mono text-sm tabular-nums">
                            {lotMoney(lot, val?.breakdown?.proceeds)}
                          </div>
                          {!lot.is_redacted &&
                            val?.breakdown &&
                            val.breakdown.couponsNetted > 0 && (
                              <div className="text-muted-foreground text-xs">
                                {t('stats.coupons_already_paid', {
                                  amount: lotMoney(
                                    lot,
                                    val.breakdown.couponsNetted
                                  ),
                                })}
                              </div>
                            )}
                        </TableCell>
                        <TableCell>
                          {nextChange ? (
                            <Badge
                              variant={
                                nextChange.kind === 'drop'
                                  ? 'destructive'
                                  : 'secondary'
                              }
                            >
                              {nextChange.kind === 'drop'
                                ? t('holdings.last_day_chip', {
                                    date: lastDayBefore(nextChange.date),
                                    rate: formatRateBp(nextChange.rateBefore),
                                  })
                                : t('holdings.rate_rises_chip', {
                                    date: nextChange.date,
                                    rate: formatRateBp(nextChange.rateAfter),
                                  })}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-xs">
                              —
                            </span>
                          )}
                        </TableCell>
                        <TableCell
                          className="text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canManage && !lot.is_redacted && (
                            <div className="flex justify-end gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onOpenCoupon(lot)}
                              >
                                {t('actions.record_coupon')}
                              </Button>
                              <Button size="sm" onClick={() => onOpenSell(lot)}>
                                {t('actions.sell')}
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('holdings.coming_up')}</CardTitle>
            <CardDescription>{t('holdings.coming_up_sub')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {upcomingChanges.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t('lot_detail.no_changes')}
              </p>
            ) : (
              upcomingChanges.slice(0, 6).map(({ lotId, change }) => (
                <div
                  key={`${lotId}-${change.day}`}
                  className="flex items-start justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm"
                >
                  <div>
                    <div className="font-medium">{change.date}</div>
                    <div className="text-muted-foreground text-xs">
                      {formatRateBp(change.rateBefore)} →{' '}
                      {formatRateBp(change.rateAfter)}
                    </div>
                  </div>
                  <Badge
                    variant={
                      change.kind === 'drop' ? 'destructive' : 'secondary'
                    }
                  >
                    {money(
                      change.tableReturnAfter - change.tableReturnBefore,
                      globalHidden,
                      valByLotId.get(lotId)?.currency ?? currency
                    )}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
