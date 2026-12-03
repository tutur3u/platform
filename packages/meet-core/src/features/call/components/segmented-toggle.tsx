'use client';

import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps } from 'react';

/** One segmented choice: a sunken track whose selected item is a raised thumb. */
export function SegmentedToggle(
  props: Omit<
    Extract<ComponentProps<typeof ToggleGroup>, { type: 'single' }>,
    'type' | 'variant' | 'size'
  >
) {
  return <ToggleGroup type="single" variant="segmented" {...props} />;
}

/** On touch screens each choice is a 44px target. */
export function SegmentedToggleItem({
  className,
  ...props
}: Omit<ComponentProps<typeof ToggleGroupItem>, 'variant' | 'size'>) {
  return (
    <ToggleGroupItem
      className={cn('pointer-coarse:h-11', className)}
      {...props}
    />
  );
}
