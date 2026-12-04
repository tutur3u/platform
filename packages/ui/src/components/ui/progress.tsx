'use client';

import * as ProgressPrimitive from '@radix-ui/react-progress';
import { cn } from '@tuturuuu/utils/format';
import type * as React from 'react';

const INDICATOR_TONES = {
  default: 'bg-primary',
  warning: 'bg-dynamic-orange',
  critical: 'bg-dynamic-red',
  muted: 'bg-muted-foreground',
  success: 'bg-dynamic-green',
  caution: 'bg-dynamic-yellow',
  neutral: 'bg-dynamic-gray',
  // The design system's categorical chart palette, for one bar per category.
  'chart-1': 'bg-chart-1',
  'chart-2': 'bg-chart-2',
  'chart-3': 'bg-chart-3',
  'chart-4': 'bg-chart-4',
  'chart-5': 'bg-chart-5',
} as const;

/** The categorical tones in palette order. */
export const PROGRESS_CATEGORY_TONES = [
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
] as const satisfies readonly (keyof typeof INDICATOR_TONES)[];

/** The tone for the category at `index`, cycling through the palette. */
export function progressCategoryTone(index: number) {
  const tones = PROGRESS_CATEGORY_TONES;
  return tones[((index % tones.length) + tones.length) % tones.length]!;
}

export type ProgressTone = keyof typeof INDICATOR_TONES;

/** The fill class of a tone, for a legend swatch that matches its bar. */
export function progressToneClass(tone: ProgressTone) {
  return INDICATOR_TONES[tone];
}

function Progress({
  className,
  indicatorClassName,
  indicatorStyle,
  indicatorTone = 'default',
  track = 'primary',
  grow = false,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & {
  indicatorClassName?: string;
  indicatorStyle?: React.CSSProperties;
  indicatorTone?: ProgressTone;
  track?: 'primary' | 'muted';
  /** The bar grows in from the start when it mounts, unless motion is reduced. */
  grow?: boolean;
}) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(
        'relative h-2 w-full overflow-hidden rounded-full',
        track === 'muted' ? 'bg-muted' : 'bg-primary/20',
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn(
          'h-full w-full flex-1 transition-all',
          INDICATOR_TONES[indicatorTone],
          grow && 'motion-safe:animate-bar-grow',
          indicatorClassName
        )}
        style={{
          transform: `translateX(-${100 - (value || 0)}%)`,
          ...indicatorStyle,
        }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
