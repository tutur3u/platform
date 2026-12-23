'use client';

import {
  Check,
  ChevronDown,
  CircleAlert,
  ShieldAlert,
  X,
} from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import { FinancePanel } from '@tuturuuu/ui/finance/shared/finance-page';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { ComingUp } from './coming-up';
import { lotCurrency } from './format';
import { NextChangeCard } from './next-change-card';
import { type FiguresState, OverviewTotals } from './overview-totals';
import { PurchaseList } from './purchase-list';
import {
  bestLaterChange,
  groupPurchases,
  interestMayBeMissing,
  mainChange,
  upcomingChanges,
} from './purchases';
import type {
  InstrumentCoupon,
  InstrumentLotRow,
  PortfolioResponse,
  ValuationResponse,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';

interface HoldingsViewProps {
  portfolio: PortfolioResponse;
  valuation: ValuationResponse | null;
  currency: string;
  canManage: boolean;
  /** The opened certificate, beside the list or, on a phone, instead of it. */
  detail?: ReactNode;
  figures?: FiguresState;
  onRetry?: () => void;
  onSelectLot: (lotId: string) => void;
  onResolveCouponReview: (
    lotId: string,
    couponId: string,
    decision: 'confirm_received' | 'dismiss'
  ) => Promise<void>;
  selectedLotId?: string | null;
}

export function HoldingsView({
  portfolio,
  valuation,
  currency,
  canManage,
  detail,
  figures = valuation ? 'ready' : 'failed',
  onRetry,
  onSelectLot,
  onResolveCouponReview,
  selectedLotId = null,
}: HoldingsViewProps) {
  const { t } = useInstrumentFormat();
  const held = portfolio.lots.filter((l) => l.status === 'holding');
  const closed = portfolio.lots.filter((l) => l.status !== 'holding');
  const purchases = groupPurchases(
    held,
    portfolio.products,
    figures === 'ready' ? valuation : null
  );
  const changes = upcomingChanges(purchases);
  const asOf = valuation?.asOf ?? null;
  const main = asOf ? mainChange(changes, asOf) : null;
  const isReady = figures === 'ready' && valuation !== null;
  const counts = held.map((lot) => lot.quantity);

  return (
    <div className="space-y-5">
      <div className={cn('space-y-5', detail && 'max-lg:hidden')}>
        <div className="grid gap-5 lg:grid-cols-5">
          <OverviewTotals
            certificateCount={
              counts.includes(null)
                ? null
                : counts.reduce<number>((sum, n) => sum + (n ?? 0), 0)
            }
            className={main ? 'lg:col-span-3' : 'lg:col-span-5'}
            currency={currency}
            figures={figures}
            interestMissing={
              asOf !== null &&
              held.some((lot) =>
                interestMayBeMissing(lot, portfolio.series, asOf)
              )
            }
            onRetry={onRetry}
            valuation={valuation}
          />
          {main && asOf && (
            <NextChangeCard
              asOf={asOf}
              best={bestLaterChange(changes, main)}
              change={main}
              className="lg:col-span-2"
              currency={currency}
              onOpenLot={onSelectLot}
            />
          )}
        </div>
        {held.some((l) => l.is_confidential) && (
          <Alert>
            <ShieldAlert className="size-4" />
            <AlertTitle>{t('holdings.confidential_badge')}</AlertTitle>
            <AlertDescription>
              {t('holdings.wallet_balance_notice')}
            </AlertDescription>
          </Alert>
        )}
        <CouponReviews
          canManage={canManage}
          currency={currency}
          lots={held}
          onResolve={onResolveCouponReview}
          portfolio={portfolio}
        />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-5">
        <div
          className={cn(
            'min-w-0 space-y-5',
            detail || isReady ? 'lg:col-span-3' : 'lg:col-span-5',
            detail && 'max-lg:hidden'
          )}
        >
          {purchases.length > 0 && (
            <Card className="min-w-0">
              <h2 className="px-4 pt-5 font-bold text-base tracking-tight sm:px-5">
                {t('holdings.heading')}
              </h2>
              <PurchaseList
                asOf={asOf ?? ''}
                currency={currency}
                figures={figures}
                onOpenLot={onSelectLot}
                purchases={purchases}
                rateTables={isReady ? portfolio.rate_tables : []}
                selectedLotId={selectedLotId}
              />
            </Card>
          )}
          <ClosedLots
            lots={closed}
            onOpenLot={onSelectLot}
            portfolio={portfolio}
            selectedLotId={selectedLotId}
          />
        </div>
        {detail ? (
          <div className="min-w-0 lg:col-span-2">{detail}</div>
        ) : (
          isReady && (
            <div className="min-w-0 lg:col-span-2">
              <ComingUp
                changes={changes.filter((change) => change !== main)}
                currency={currency}
              />
            </div>
          )
        )}
      </div>
    </div>
  );
}

function CouponReviews({
  canManage,
  currency,
  lots,
  onResolve,
  portfolio,
}: {
  canManage: boolean;
  currency: string;
  lots: InstrumentLotRow[];
  onResolve: HoldingsViewProps['onResolveCouponReview'];
  portfolio: PortfolioResponse;
}) {
  const { bankName, certificates, day, money, t } = useInstrumentFormat();
  const waiting = lots.flatMap((lot) =>
    lot.coupons
      .filter((coupon) => coupon.status === 'needs_review')
      .map((coupon: InstrumentCoupon) => ({ coupon, lot }))
  );
  if (waiting.length === 0) return null;
  return (
    <FinancePanel
      icon={<CircleAlert className="text-warning" />}
      title={t('holdings.review_queue_title')}
    >
      <p className="text-muted-foreground text-sm">
        {t('holdings.review_queue_sub')}
      </p>
      <ul className="divide-y">
        {waiting.map(({ coupon, lot }) => (
          <li
            key={coupon.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0"
          >
            <div className="text-sm">
              <p className="font-semibold tabular-nums">
                {money(coupon.amount, {
                  currency: lotCurrency(lot, portfolio.products, currency),
                  hidden: lot.is_redacted,
                })}
                {', '}
                {day(coupon.pay_date)}
              </p>
              <p className="text-muted-foreground">
                {bankName(
                  portfolio.products.find((p) => p.id === lot.product_id)
                )}
                , {t('units.bought_on', { date: day(lot.purchase_date) })}
                {lot.quantity !== null && `, ${certificates(lot.quantity)}`}
              </p>
            </div>
            {canManage && !lot.is_redacted && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() =>
                    void onResolve(lot.id, coupon.id, 'confirm_received')
                  }
                >
                  <Check />
                  {t('actions.confirm_received')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void onResolve(lot.id, coupon.id, 'dismiss')}
                >
                  <X />
                  {t('actions.dismiss')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </FinancePanel>
  );
}

/** Sold and voided certificates stay reachable, out of the way of held ones. */
function ClosedLots({
  lots,
  onOpenLot,
  portfolio,
  selectedLotId,
}: {
  lots: InstrumentLotRow[];
  onOpenLot: (lotId: string) => void;
  portfolio: PortfolioResponse;
  selectedLotId: string | null;
}) {
  const { bankName, certificates, day, t } = useInstrumentFormat();
  if (lots.length === 0) return null;
  return (
    <Card className="min-w-0">
      <Collapsible defaultOpen={lots.some((lot) => lot.id === selectedLotId)}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group flex w-full items-center justify-between rounded-xl px-4 py-4 font-medium text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
          >
            {t('overview.closed_heading', { count: lots.length })}
            <ChevronDown
              aria-hidden
              className="size-4 transition-transform group-data-[state=open]:rotate-180"
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="space-y-0.5 px-1 pb-2 sm:px-2">
            {lots.map((lot) => (
              <li key={lot.id}>
                <button
                  type="button"
                  aria-current={selectedLotId === lot.id || undefined}
                  data-lot-id={lot.id}
                  onClick={() => onOpenLot(lot.id)}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selectedLotId === lot.id && 'bg-accent'
                  )}
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">
                      {bankName(
                        portfolio.products.find((p) => p.id === lot.product_id)
                      )}
                    </span>
                    <span className="block text-muted-foreground">
                      {t('units.bought_on', { date: day(lot.purchase_date) })}
                      {lot.quantity !== null &&
                        `, ${certificates(lot.quantity)}`}
                    </span>
                  </span>
                  <Badge variant="secondary">
                    {t(
                      lot.status === 'void'
                        ? 'lot_detail.status_void'
                        : 'lot_detail.status_sold'
                    )}
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
