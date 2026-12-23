'use client';

import { useQuery } from '@tanstack/react-query';
import { FinancePanel } from '@tuturuuu/ui/finance/shared/finance-page';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import type { CSSProperties } from 'react';
import { instrumentsUrl } from './api';
import type { ProjectionResponse } from './types';
import { useInstrumentFormat } from './use-instrument-format';

const YEARS = 10;

const LINES = [
  { dash: '', key: 'today', label: 'plan.same_rates', tone: 'text-chart-1' },
  {
    dash: '6 3',
    key: 'minus2',
    label: 'plan.lower_rates',
    tone: 'text-chart-3',
  },
  {
    dash: '2 3',
    key: 'noReinvest',
    label: 'plan.not_again',
    tone: 'text-muted-foreground',
  },
] as const;

/** Ten years ahead in three lines; the full forecast has the rest. */
export function Outlook({
  currency,
  wsId,
}: {
  currency: string;
  wsId: string;
}) {
  const { amountsHidden, locale, money, t } = useInstrumentFormat();
  const { data, isError, isLoading } = useQuery({
    gcTime: 0,
    queryFn: async () => {
      const res = await fetch(
        instrumentsUrl(wsId, `projection?horizonYears=${YEARS}`)
      );
      if (!res.ok) throw new Error('Projection failed');
      return (await res.json()) as ProjectionResponse;
    },
    queryKey: ['instrument-outlook', wsId],
    refetchOnWindowFocus: false,
    retry: false,
  });
  const scenarios = data?.scenarios;
  const title = t('plan.outlook_heading', { years: YEARS });

  if (isLoading) {
    return (
      <FinancePanel title={title}>
        <LoadingRegion srLabel={t('plan.loading')}>
          <Skeleton className="h-52 w-full" />
        </LoadingRegion>
      </FinancePanel>
    );
  }
  if (!scenarios || amountsHidden || data.hasHiddenConfidentialLots) {
    return (
      <FinancePanel title={title}>
        <p className="text-muted-foreground text-sm">
          {isError
            ? t('errors.load_failed')
            : data?.hasMixedCurrencies
              ? t('stats.mixed_currencies_hint')
              : data?.hasHiddenConfidentialLots
                ? t('stats.hidden_totals_hint')
                : amountsHidden
                  ? t('stats.hidden_amounts_hint')
                  : data?.chartsUnavailable
                    ? t(`projection.charts_${data.chartsUnavailable}`)
                    : t('plan.no_outlook')}
        </p>
      </FinancePanel>
    );
  }

  const options = { currency: data.currency ?? currency };
  const highest = Math.max(
    1,
    ...LINES.flatMap(({ key }) =>
      scenarios[key].weeklySeries.map((point) => point.nominal)
    )
  );
  const step = 10 ** Math.floor(Math.log10(highest)) / 2;
  const top = Math.ceil(highest / step) * step;
  const y = (value: number) => 100 - (value / top) * 100;
  const round = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    notation: 'compact',
  });

  return (
    <FinancePanel title={title}>
      <p className="text-muted-foreground text-sm">{t('plan.outlook_sub')}</p>
      <div className="flex gap-2 pt-2">
        <div className="relative w-14 shrink-0 text-muted-foreground text-xs tabular-nums">
          {[0, top / 2, top].map((tick) => (
            <span
              key={tick}
              className="absolute top-(--at) right-0 -translate-y-1/2 whitespace-nowrap"
              style={{ '--at': `${y(tick)}%` } as CSSProperties}
            >
              {round.format(tick)}
            </span>
          ))}
        </div>
        <div role="img" aria-label={title} className="relative h-52 flex-1">
          {[0, top / 2, top].map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 top-(--at) border-t"
              style={{ '--at': `${y(tick)}%` } as CSSProperties}
            />
          ))}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden
            className="absolute inset-0 size-full"
          >
            {LINES.map(({ dash, key, tone }) => {
              const points = scenarios[key].weeklySeries;
              return (
                <path
                  key={key}
                  className={tone}
                  d={points
                    .map(
                      (point, i) =>
                        `${i ? 'L' : 'M'}${((i / Math.max(1, points.length - 1)) * 100).toFixed(2)} ${y(point.nominal).toFixed(2)}`
                    )
                    .join('')}
                  fill="none"
                  stroke="currentColor"
                  strokeDasharray={dash}
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
        </div>
      </div>
      <div className="flex justify-between pl-16 text-muted-foreground text-xs">
        <span>{t('timeline.today')}</span>
        <span>{t('plan.years', { years: YEARS / 2 })}</span>
        <span>{t('plan.years', { years: YEARS })}</span>
      </div>
      <ul className="space-y-1.5 border-t pt-3 text-sm">
        {LINES.map(({ dash, key, label, tone }) => (
          <li key={key} className="flex items-center gap-2.5">
            <svg
              width="24"
              height="4"
              aria-hidden
              className={cn('shrink-0', tone)}
            >
              <line
                x1="0"
                x2="24"
                y1="2"
                y2="2"
                stroke="currentColor"
                strokeDasharray={dash}
                strokeWidth="3"
              />
            </svg>
            <span className="flex-1">{t(label)}</span>
            <span className="font-semibold tabular-nums">
              {money(
                scenarios[key].milestones.find((m) => m.years === YEARS)
                  ?.nominal,
                options
              )}
            </span>
          </li>
        ))}
      </ul>
    </FinancePanel>
  );
}
