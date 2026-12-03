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
} as const;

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
  indicatorTone?: keyof typeof INDICATOR_TONES;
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
