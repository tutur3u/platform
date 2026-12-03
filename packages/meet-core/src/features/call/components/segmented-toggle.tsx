'use client';

import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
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

export function SegmentedToggleItem(
  props: Omit<ComponentProps<typeof ToggleGroupItem>, 'variant' | 'size'>
) {
  return <ToggleGroupItem {...props} />;
}
