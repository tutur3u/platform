'use client';

import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

// Static shades approximating the grid's opacity ramp over bg-dynamic-green/70.
const HEAT_SWATCHES = [
  'bg-foreground/10',
  'bg-dynamic-green/20',
  'bg-dynamic-green/35',
  'bg-dynamic-green/50',
  'bg-dynamic-green/70',
];

/** Scale from nobody to everyone available, matching the group grid's shading. */
export function HeatLegend() {
  const t = useTranslations('meet-together-plan-details');
  const { planUsers, filteredUserIds } = useTimeBlocking();
  const total =
    filteredUserIds.length > 0 ? filteredUserIds.length : planUsers.length;

  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs tabular-nums">
      <span>0</span>
      <span aria-hidden className="flex gap-0.5">
        {HEAT_SWATCHES.map((swatch) => (
          <span key={swatch} className={cn('h-2.5 w-3.5 rounded-sm', swatch)} />
        ))}
      </span>
      <span>{t('count_available', { count: total })}</span>
    </div>
  );
}

/** Swatches for the three states someone can paint on their own grid. */
export function PaintLegend() {
  const t = useTranslations('meet-together-plan-details');
  const items = [
    { label: t('unavailable'), swatch: 'bg-dynamic-red/20' },
    { label: t('tentative'), swatch: 'bg-dynamic-yellow/70' },
    { label: t('available'), swatch: 'bg-dynamic-green/70' },
  ];

  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn('h-2.5 w-3.5 rounded-sm', item.swatch)}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
