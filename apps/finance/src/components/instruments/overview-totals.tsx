'use client';

import { CircleAlert, RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { FactRow } from './fact-row';
import { InterestNote } from './interest-note';
import type { ValuationResponse } from './types';
import { useInstrumentFormat } from './use-instrument-format';

export type FiguresState = 'failed' | 'loading' | 'ready';

function Headline({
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
      <h2 className="font-semibold text-muted-foreground text-sm">{label}</h2>
      <p
        className={cn(
          'wrap-break-word mt-1 font-extrabold text-3xl tabular-nums tracking-tight lg:text-4xl',
          tone
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function OverviewTotals({
  certificateCount,
  className,
  currency,
  figures,
  interestMissing,
  onRetry,
  valuation,
}: {
  certificateCount: number | null;
  className?: string;
  currency: string;
  figures: FiguresState;
  interestMissing: boolean;
  onRetry?: () => void;
  valuation: ValuationResponse | null;
}) {
  const { amountsHidden, money, signedMoney, t } = useInstrumentFormat();

  if (figures === 'loading') {
    return (
      <Card className={cn('p-5 lg:p-6', className)}>
        <LoadingRegion srLabel={t('states.figures_loading')}>
          <div className="grid gap-5 sm:grid-cols-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
          <Skeleton className="mt-5 h-20 w-full" />
        </LoadingRegion>
      </Card>
    );
  }

  if (figures === 'failed' || !valuation) {
    return (
      <Card className={cn('flex flex-col justify-center', className)}>
        <Empty
          compact
          announce
          icon={CircleAlert}
          headingLevel={2}
          title={t('states.figures_failed_title')}
          description={t('states.figures_failed_description')}
          action={
            onRetry && (
              <Button variant="outline" onClick={onRetry}>
                <RefreshCw />
                {t('states.retry')}
              </Button>
            )
          }
        />
      </Card>
    );
  }

  const hidden = valuation.hasHiddenConfidentialLots;
  const totals = hidden ? null : valuation.totals;
  const options = { currency: valuation.currency ?? currency, hidden };
  const reason = valuation.hasMixedCurrencies
    ? t('stats.mixed_currencies_hint')
    : hidden
      ? t('stats.hidden_totals_hint')
      : amountsHidden
        ? t('stats.hidden_amounts_hint')
        : totals
          ? null
          : t('states.no_total');

  return (
    <Card
      className={cn(
        'flex flex-col justify-between gap-5 p-5 lg:p-6',
        className
      )}
    >
      <div className="space-y-4">
        <div className="grid gap-5 sm:grid-cols-2">
          <Headline
            label={t('overview.if_sold_today')}
            value={money(totals?.proceeds, options)}
          />
          <Headline
            label={t('overview.earned_so_far')}
            tone="text-success"
            value={signedMoney(totals?.tableReturn, options)}
          />
        </div>
        {reason ? (
          <p className="text-muted-foreground text-sm">{reason}</p>
        ) : interestMissing ? (
          <InterestNote recorded={totals?.couponsPaid} />
        ) : null}
      </div>
      <dl className="grid gap-2.5 border-t pt-4">
        <FactRow label={t('overview.invested')}>
          {money(totals?.principal, options)}
        </FactRow>
        <FactRow label={t('overview.interest_received')}>
          {money(totals?.couponsPaid, options)}
        </FactRow>
        {certificateCount !== null && (
          <FactRow label={t('overview.certificate_count')}>
            {certificateCount}
          </FactRow>
        )}
      </dl>
    </Card>
  );
}
