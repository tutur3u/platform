'use client';

import { ArrowLeft, Ellipsis, X } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useEffect, useRef } from 'react';
import { FactRow } from './fact-row';
import { InterestNote } from './interest-note';
import type { FiguresState } from './overview-totals';
import { usePayoffCurve } from './payoff-curve';
import { interestMayBeMissing } from './purchases';
import { RateTimeline } from './rate-timeline';
import { SaleDateChart, withToday } from './sale-date-chart';
import type {
  InstrumentLotRow,
  LotValuationItem,
  PortfolioResponse,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';
import type { VoidTarget } from './void-record-dialog';

interface LotDetailViewProps {
  asOf: string | null;
  canManage: boolean;
  currency: string;
  figures: FiguresState;
  lot: InstrumentLotRow;
  onClose: () => void;
  onOpenCoupon: (lot: InstrumentLotRow) => void;
  onOpenSell: (lot: InstrumentLotRow) => void;
  onVoid: (target: VoidTarget) => void;
  portfolio: PortfolioResponse;
  valuation: LotValuationItem | null;
  wsId: string;
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="space-y-3 p-4 sm:p-5">
      <h3 className="font-bold text-sm">{title}</h3>
      {children}
    </section>
  );
}

function Amount({
  label,
  tone,
  value,
}: {
  label: string;
  tone?: string;
  value: string;
}) {
  return (
    <div className="min-w-0">
      <p className="font-semibold text-muted-foreground text-xs">{label}</p>
      <p
        className={cn(
          'wrap-break-word font-extrabold text-xl tabular-nums tracking-tight',
          tone
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function LotDetailView({
  asOf,
  canManage,
  currency,
  figures,
  lot,
  onClose,
  onOpenCoupon,
  onOpenSell,
  onVoid,
  portfolio,
  valuation,
  wsId,
}: LotDetailViewProps) {
  const {
    amountsHidden,
    bankName,
    certificates,
    day,
    money,
    signedMoney,
    t,
    tierName,
  } = useInstrumentFormat();
  const heading = useRef<HTMLHeadingElement>(null);
  const redacted = amountsHidden || lot.is_redacted;
  const payoff = usePayoffCurve(wsId, lot, redacted);
  const isHeld = lot.status === 'holding';
  const canChange = canManage && !lot.is_redacted;
  // A lot opened by a partial sale goes with that sale.
  const canVoidLot = canChange && isHeld && !lot.parent_lot_id;
  const product = portfolio.products.find((p) => p.id === lot.product_id);
  const table = portfolio.rate_tables.find((rt) => rt.id === lot.rate_table_id);
  const tier = table?.tiers.find((tr) => tr.tier_index === lot.tier_index);
  const breakdown = valuation?.breakdown ?? null;
  const options = { currency, hidden: lot.is_redacted };
  const price = lot.price_per_certificate ?? lot.face_value;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (window.matchMedia?.('(max-width: 1023px)').matches) {
      heading.current?.scrollIntoView?.({ block: 'center' });
    }
  }, [lot.id]);

  function noChartReason() {
    if (lot.is_redacted) return t('stats.hidden_totals_hint');
    if (amountsHidden) return t('stats.hidden_amounts_hint');
    if (!isHeld) return t('lot_detail.not_held');
    if (payoff.tooLarge) return t('lot_detail.curve_too_large');
    return t('lot_detail.curve_unavailable');
  }

  return (
    <Card className="min-w-0">
      <div className="p-4 pb-0 lg:hidden">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={onClose}>
          <ArrowLeft />
          {t('certificate.back')}
        </Button>
      </div>
      <div className="flex items-start justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <h2
            ref={heading}
            tabIndex={-1}
            className="font-extrabold text-xl tracking-tight outline-none"
          >
            {lot.quantity === null
              ? t('holdings.confidential_badge')
              : certificates(lot.quantity)}
          </h2>
          <p className="text-muted-foreground text-sm">
            {bankName(product)},{' '}
            {t('units.bought_on', { date: day(lot.purchase_date) })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isHeld && (
            <Badge variant="secondary">
              {t(
                lot.status === 'void'
                  ? 'lot_detail.status_void'
                  : 'lot_detail.status_sold'
              )}
            </Badge>
          )}
          {!canManage && (
            <Badge variant="secondary" className="lg:hidden">
              {t('states.view_only')}
            </Badge>
          )}
          {canVoidLot && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('certificate.more_actions')}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() =>
                    onVoid({
                      date: lot.purchase_date,
                      kind: 'lot',
                      lotId: lot.id,
                      recordId: lot.id,
                    })
                  }
                >
                  {t('void.lot_action')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="max-lg:hidden"
            aria-label={t('certificate.close')}
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
      </div>

      {isHeld && (
        <div className="space-y-3 px-4 pb-5 sm:px-5">
          {figures === 'loading' ? (
            <LoadingRegion srLabel={t('states.figures_loading')}>
              <div className="grid grid-cols-2 gap-4">
                <Skeleton className="h-11 w-full" />
                <Skeleton className="h-11 w-full" />
              </div>
            </LoadingRegion>
          ) : figures === 'failed' ? (
            <p className="text-sm">{t('states.figures_failed_title')}</p>
          ) : !breakdown && !lot.is_redacted ? (
            <p className="text-sm">{t('certificate.no_price_today')}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4">
                <Amount
                  label={t('overview.if_sold_today')}
                  value={money(breakdown?.proceeds, options)}
                />
                <Amount
                  label={t('overview.earned_so_far')}
                  tone="text-success"
                  value={signedMoney(breakdown?.tableReturn, options)}
                />
              </div>
              {!redacted &&
                asOf &&
                interestMayBeMissing(lot, portfolio.series, asOf) && (
                  <InterestNote recorded={breakdown?.couponsNetted} />
                )}
            </>
          )}
          {canChange && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="outline" onClick={() => onOpenSell(lot)}>
                {t('actions.preview_sale')}
              </Button>
              <Button variant="ghost" onClick={() => onOpenCoupon(lot)}>
                {t('actions.record_coupon')}
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="divide-y border-t">
        {isHeld && table && asOf && !lot.is_redacted && (
          <Section title={t('certificate.rate_heading')}>
            <RateTimeline asOf={asOf} lot={lot} table={table} />
            <p className="text-muted-foreground text-xs">
              {t('lot_detail.band_applies_all_days')}{' '}
              {t('lot_detail.price_base')}
            </p>
          </Section>
        )}
        <Section title={t('lot_detail.return_by_sell_date')}>
          <SaleDateChart
            key={lot.id}
            currency={currency}
            emptyReason={noChartReason()}
            heldDays={breakdown?.daysHeld ?? 1}
            isLoading={!redacted && isHeld && payoff.isLoading}
            points={redacted ? [] : withToday(payoff.points, asOf, breakdown)}
          />
        </Section>
        <Section title={t('certificate.details_heading')}>
          <dl className="space-y-1.5">
            {product?.product_name && (
              <FactRow label={t('certificate.product')}>
                {product.product_name}
              </FactRow>
            )}
            {lot.bank_reference && (
              <FactRow label={t('certificate.reference')}>
                <span className="break-all">{lot.bank_reference}</span>
              </FactRow>
            )}
            {lot.underlying_series && (
              <FactRow label={t('certificate.series')}>
                <span className="break-all">{lot.underlying_series}</span>
              </FactRow>
            )}
            {lot.seller_name && (
              <FactRow label={t('certificate.seller')}>
                {lot.seller_name}
              </FactRow>
            )}
            {breakdown && (
              <FactRow label={t('overview.invested')}>
                {money(breakdown.principal, options)}
              </FactRow>
            )}
            {price !== lot.face_value && (
              <FactRow label={t('lot_detail.price_each')}>
                {money(price, options)}
              </FactRow>
            )}
            <FactRow label={t('certificate.face_value')}>
              {money(lot.face_value, options)}
            </FactRow>
            {tier && !lot.is_redacted && (
              <FactRow label={t('certificate.tier')}>
                {tierName(tier)}
                {table && table.tiers.length > 1 && (
                  <span className="block font-normal text-muted-foreground text-xs">
                    {lot.tier_is_manual && `${t('lot_detail.tier_is_manual')} `}
                    {t('lot_detail.tier_check')}
                  </span>
                )}
              </FactRow>
            )}
            {table && !lot.is_redacted && (
              <FactRow label={t('certificate.rates_from')}>
                {day(table.effective_from)}
              </FactRow>
            )}
            {valuation?.lastSaleDate && (
              <FactRow label={t('certificate.rates_until')}>
                {day(valuation.lastSaleDate)}
              </FactRow>
            )}
          </dl>
        </Section>
        <Section title={t('lot_detail.cash_flows')}>
          <LotHistory
            canChange={canChange}
            currency={currency}
            lot={lot}
            onVoid={onVoid}
          />
        </Section>
      </div>
    </Card>
  );
}

/** Interest and sales, each with the way to undo it. */
function LotHistory({
  canChange,
  currency,
  lot,
  onVoid,
}: {
  canChange: boolean;
  currency: string;
  lot: InstrumentLotRow;
  onVoid: (target: VoidTarget) => void;
}) {
  const { day, money, t } = useInstrumentFormat();
  const entries = [
    ...lot.coupons.map((coupon) => ({
      amount: coupon.amount,
      canVoid: coupon.status === 'received',
      date: coupon.pay_date,
      id: coupon.id,
      kind: 'coupon' as const,
      label: t('certificate.interest_entry'),
      lotId: coupon.lot_id,
      status:
        coupon.status === 'received'
          ? null
          : t(`lot_detail.status_${coupon.status}`),
    })),
    ...lot.disposals.map((sale) => ({
      amount: sale.proceeds,
      canVoid: sale.status === 'settled',
      date: sale.disposal_date,
      id: sale.id,
      kind: 'disposal' as const,
      label: t('certificate.sale_entry'),
      lotId: sale.lot_id,
      status: sale.status === 'void' ? t('lot_detail.status_void') : null,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  if (entries.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t('certificate.no_history')}
      </p>
    );
  }
  return (
    <ul className="divide-y">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-sm first:pt-0 last:pb-0"
        >
          <div>
            <p className="font-medium">{entry.label}</p>
            <p className="text-muted-foreground">
              {day(entry.date)}
              {entry.status && `, ${entry.status}`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-medium tabular-nums">
              {money(entry.amount, { currency, hidden: lot.is_redacted })}
            </span>
            {canChange && entry.canVoid && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  onVoid({
                    date: entry.date,
                    kind: entry.kind,
                    lotId: entry.lotId,
                    recordId: entry.id,
                  })
                }
              >
                {t(`void.${entry.kind}_action`)}
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
