'use client';

import { Label } from '@tuturuuu/ui/label';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { type CSSProperties, useState } from 'react';
import { FactRow } from './fact-row';
import type { LotValuationItem, PayoffCurvePoint } from './types';
import { useInstrumentFormat } from './use-instrument-format';

const SLIDER_ID = 'cctg-sell-day';

/** The server prices a selection of days, which may leave out today. */
export function withToday(
  points: PayoffCurvePoint[],
  asOf: string | null,
  breakdown: LotValuationItem['breakdown']
): PayoffCurvePoint[] {
  if (points.length === 0 || !asOf || !breakdown) return points;
  const { daysHeld: day, proceeds, rate, tableReturn } = breakdown;
  if (points.some((point) => point.day === day)) return points;
  return [...points, { date: asOf, day, proceeds, rate, tableReturn }].sort(
    (a, b) => a.day - b.day
  );
}

/** What each sale date would earn, at the days the server priced. */
export function SaleDateChart({
  currency,
  emptyReason,
  heldDays,
  isLoading,
  points,
}: {
  currency: string;
  emptyReason: string;
  heldDays: number;
  isLoading: boolean;
  points: PayoffCurvePoint[];
}) {
  const { day, money, rate, t } = useInstrumentFormat();
  const [picked, setPicked] = useState<number | null>(null);

  if (isLoading) {
    return (
      <LoadingRegion srLabel={t('lot_detail.curve_loading')}>
        <Skeleton className="h-36 w-full" />
      </LoadingRegion>
    );
  }
  const last = points.at(-1);
  if (points.length < 2 || !last) {
    return <p className="text-muted-foreground text-sm">{emptyReason}</p>;
  }

  // A sale lies ahead, so only today and later can be chosen.
  const firstAhead = points.findIndex((point) => point.day >= heldDays);
  const start = firstAhead < 0 ? points.length - 1 : firstAhead;
  const index = Math.min(points.length - 1, Math.max(start, picked ?? start));
  const active = points[index]!;

  const top = Math.max(1, ...points.map((point) => point.tableReturn));
  const x = (days: number) => (days / last.day) * 100;
  const y = (earned: number) => 100 - (earned / top) * 92;
  const line = points
    .map(
      (point, i) =>
        `${i ? 'L' : 'M'}${x(point.day).toFixed(2)} ${y(point.tableReturn).toFixed(2)}`
    )
    .join('');
  const today = Math.min(100, x(heldDays));
  const options = { currency };

  return (
    <div className="space-y-3">
      <div
        role="img"
        aria-label={t('lot_detail.return_by_sell_date')}
        className="relative h-36 border-b"
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          className="absolute inset-0 size-full text-info"
        >
          <path
            d={`${line}L100 100L${x(points[0]!.day).toFixed(2)} 100Z`}
            fill="currentColor"
            className="opacity-10"
          />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div
          className="absolute inset-y-0 left-(--at) w-px bg-muted-foreground"
          style={{ '--at': `${today}%` } as CSSProperties}
        />
        <span
          className={cn(
            'absolute top-0 left-(--at) px-1.5 text-muted-foreground text-xs',
            today > 20 && '-translate-x-full'
          )}
          style={{ '--at': `${today}%` } as CSSProperties}
        >
          {t('timeline.today')}
        </span>
        <span
          className="absolute top-(--y) left-(--x) size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-info ring-2 ring-card"
          style={
            {
              '--x': `${x(active.day)}%`,
              '--y': `${y(active.tableReturn)}%`,
            } as CSSProperties
          }
        />
      </div>
      {start < points.length - 1 && (
        <div className="space-y-1">
          <Label htmlFor={SLIDER_ID}>{t('lot_detail.sell_on_day')}</Label>
          {/* The shared slider cannot name its handle or say its date. */}
          <input
            id={SLIDER_ID}
            type="range"
            className="h-6 w-full cursor-pointer accent-info"
            min={start}
            max={points.length - 1}
            value={index}
            aria-valuetext={day(active.date)}
            onChange={(e) => setPicked(Number(e.target.value))}
            placeholder={t('lot_detail.sell_on_day')}
          />
        </div>
      )}
      <dl className="space-y-1.5" aria-live="polite">
        <FactRow label={t('certificate.sale_date')} strong>
          {day(active.date, 'weekdayYear')}
        </FactRow>
        <FactRow
          label={t('certificate.earned_at', { rate: rate(active.rate) })}
        >
          {money(active.tableReturn, options)}
        </FactRow>
        <FactRow label={t('certificate.you_receive')} strong>
          {money(active.proceeds, options)}
        </FactRow>
      </dl>
    </div>
  );
}
