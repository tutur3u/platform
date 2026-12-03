'use client';

import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps } from 'react';

/*
  One segmented choice: a sunken track whose selected item is a raised
  thumb. Sorbet already draws the default toggle group this way; the radius
  variables fall back to the classic radius so both themes share one shape,
  and the classic thumb takes the background fill because its accent matches
  the track.
*/
const track =
  'w-full gap-0.5 bg-muted p-0.5 [--toggle-group-radius:var(--sorbet-control-radius,var(--radius))]';
const thumb =
  'h-8 flex-auto gap-1.5 whitespace-nowrap px-3 text-muted-foreground data-[state=on]:text-foreground data-[state=on]:shadow-xs [--toggle-radius:max(0px,calc(var(--sorbet-control-radius,var(--radius))-2px))] [:root:not([data-ui=sorbet])_&]:data-[state=on]:[--toggle-on-bg:var(--background)]';

export function SegmentedToggle({
  className,
  ...props
}: Omit<
  Extract<ComponentProps<typeof ToggleGroup>, { type: 'single' }>,
  'type' | 'variant' | 'size'
>) {
  return (
    <ToggleGroup
      type="single"
      variant="default"
      className={cn(track, className)}
      {...props}
    />
  );
}

export function SegmentedToggleItem({
  className,
  ...props
}: Omit<ComponentProps<typeof ToggleGroupItem>, 'variant' | 'size'>) {
  return <ToggleGroupItem className={cn(thumb, className)} {...props} />;
}
