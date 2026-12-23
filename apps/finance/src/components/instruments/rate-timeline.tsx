'use client';

import { addDays, daysBetween } from '@tuturuuu/finance-core/instruments';
import { cn } from '@tuturuuu/utils/format';
import type { CSSProperties } from 'react';
import type { InstrumentLotRow, InstrumentRateTable } from './types';
import { useInstrumentFormat } from './use-instrument-format';

interface Step {
  endDay: number;
  rate: number;
  startDay: number;
}

/** The saved rate of each holding period, for the tier of this certificate. */
export function timelineSteps(
  lot: Pick<InstrumentLotRow, 'tier_index'>,
  table: InstrumentRateTable
): Step[] {
  return [...table.bands]
    .sort((a, b) => a.min_days - b.min_days)
    .flatMap((band) => {
      const cell = table.cells.find(
        (c) =>
          c.band_index === band.band_index && c.tier_index === lot.tier_index
      );
      return cell
        ? [
            {
              endDay: band.max_days,
              rate: Math.round(Number(cell.annual_rate) * 100),
              startDay: band.min_days,
            },
          ]
        : [];
    });
}

/** Marks closer than this share of the width would print over each other. */
const MIN_MARK_GAP = 14;
/** Marks closer than this would touch on a phone, so it leaves them out. */
const MIN_PHONE_MARK_GAP = 20;
const MIN_YEAR_MARK_GAP = 28;
const MIN_LABEL_WIDTH = 11;

/** Bar height is the rate and bar width its days; today is a line across. */
export function RateTimeline({
  asOf,
  lot,
  table,
}: {
  asOf: string;
  lot: InstrumentLotRow;
  table: InstrumentRateTable;
}) {
  const { day, rate, t } = useInstrumentFormat();
  const steps = timelineSteps(lot, table);
  const last = steps.at(-1);
  if (!last) return null;

  const held = daysBetween(lot.purchase_date, asOf);
  const highest = Math.max(1, ...steps.map((step) => step.rate));
  const percent = (days: number) =>
    Math.min(100, Math.max(0, (days / last.endDay) * 100));
  const today = percent(held);
  const dateOf = (days: number) => addDays(lot.purchase_date, days);
  const current = steps.find((s) => held >= s.startDay && held <= s.endDay);

  const marks: Array<{
    at: number;
    label: string;
    last: boolean;
    tight: boolean;
  }> = [];
  for (const step of steps) {
    if (step.startDay <= held) continue;
    const at = percent(step.startDay);
    const isLast = step === last;
    // The last date carries its year, and near the edge it grows to the left.
    const gap = isLast && at > 80 ? MIN_YEAR_MARK_GAP : MIN_MARK_GAP;
    const space = at - (marks.at(-1)?.at ?? -100);
    if (space < gap) continue;
    marks.push({
      at,
      label: day(dateOf(step.startDay), isLast ? 'full' : 'short'),
      last: isLast,
      tight: !isLast && space < MIN_PHONE_MARK_GAP,
    });
  }

  const description = [
    t('timeline.label'),
    ...steps.map((step) =>
      t('timeline.step', {
        date: day(dateOf(step.startDay)),
        rate: rate(step.rate),
      })
    ),
    current
      ? t('timeline.today_rate', { rate: rate(current.rate) })
      : t('timeline.today_none'),
  ].join('. ');

  return (
    <div role="img" aria-label={description} className="select-none text-xs">
      <div className="relative h-5">
        <span
          className={cn(
            'absolute left-(--at) whitespace-nowrap font-semibold',
            today > 80 ? '-translate-x-full' : today >= 12 && '-translate-x-1/2'
          )}
          style={{ '--at': `${today}%` } as CSSProperties}
        >
          {t('timeline.today')}
        </span>
      </div>
      <div className="relative flex h-16 items-end gap-0.5">
        {steps.map((step, index) => {
          const days = step.endDay - step.startDay + 1;
          const width = (days / last.endDay) * 100;
          const isCurrent = step === current;
          const falls = index > 0 && step.rate < steps[index - 1]!.rate;
          // Beside the line for today, the rate takes the wider side.
          const passed = isCurrent ? (held - step.startDay) / days : 0;
          const labelWidth = width * Math.max(passed, 1 - passed);
          const inset = `${(Math.min(passed, 1 - passed) * 100).toFixed(1)}%`;
          return (
            <div
              key={step.startDay}
              className={cn(
                'h-(--height) w-(--width) min-w-0 overflow-hidden rounded-t-sm border-t-2 pt-1 text-center font-semibold tabular-nums',
                step.endDay < held
                  ? 'border-muted-foreground/40 bg-foreground/5 text-muted-foreground'
                  : isCurrent
                    ? 'border-info bg-info text-background'
                    : falls
                      ? 'border-warning bg-warning/10'
                      : 'border-info bg-info/10'
              )}
              style={
                {
                  '--height': `${(step.rate / highest) * 100}%`,
                  '--width': `${width}%`,
                } as CSSProperties
              }
            >
              {labelWidth > MIN_LABEL_WIDTH && (
                <span
                  className={cn(
                    'flex justify-center',
                    passed > 0.5 ? 'pr-(--inset)' : 'pl-(--inset)'
                  )}
                  style={{ '--inset': inset } as CSSProperties}
                >
                  {rate(step.rate)}
                </span>
              )}
            </div>
          );
        })}
        <div
          className="absolute -top-1 bottom-0 left-(--at) w-0.5 bg-foreground outline outline-card"
          style={{ '--at': `${today}%` } as CSSProperties}
        />
      </div>
      <div className="relative mt-1 h-4 text-muted-foreground tabular-nums">
        {(marks[0]?.at ?? 100) > 24 && (
          <span className="absolute left-0">
            {day(lot.purchase_date, 'short')}
          </span>
        )}
        {marks.map((mark) => (
          <span
            key={mark.at}
            className={cn(
              'absolute left-(--at) whitespace-nowrap',
              mark.tight && 'max-sm:hidden',
              mark.at > 80
                ? '-translate-x-full'
                : mark.at >= 8 && !mark.last && '-translate-x-1/2'
            )}
            style={{ '--at': `${mark.at}%` } as CSSProperties}
          >
            {mark.label}
          </span>
        ))}
      </div>
    </div>
  );
}
