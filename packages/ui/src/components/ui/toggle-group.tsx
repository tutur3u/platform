'use client';

import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { cn } from '@tuturuuu/utils/format';
import type { VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { toggleVariants } from './toggle';

type ToggleGroupLayout = 'segmented' | 'tiles';
type ToggleGroupDensity = 'default' | 'compact';
type ToggleGroupVariant =
  | VariantProps<typeof toggleVariants>['variant']
  | 'segmented';
type ToggleGroupVariantProps = Omit<
  VariantProps<typeof toggleVariants>,
  'variant'
> & { variant?: ToggleGroupVariant };

/*
  The segmented variant is one choice drawn as a sunken track whose selected
  item is a raised thumb. Sorbet styles it through the same --toggle-*
  variables as the default group; the radius variables fall back to the
  classic radius so both themes share one shape, and the classic thumb takes
  the background fill because its accent matches the track.
*/
const segmentedTrack =
  'w-full gap-0.5 bg-muted p-0.5 [--toggle-group-radius:var(--sorbet-control-radius,var(--radius))]';
const segmentedThumb =
  'h-8 flex-auto gap-1.5 whitespace-nowrap px-3 text-muted-foreground data-[state=on]:text-foreground data-[state=on]:shadow-xs [--toggle-radius:max(0px,calc(var(--sorbet-control-radius,var(--radius))-2px))] [:root:not([data-ui=sorbet])_&]:data-[state=on]:[--toggle-on-bg:var(--background)]';

function toToggleVariant(variant: ToggleGroupVariant) {
  return variant === 'segmented' ? 'default' : variant;
}

const ToggleGroupContext = React.createContext<
  ToggleGroupVariantProps & {
    layout?: ToggleGroupLayout;
    density?: ToggleGroupDensity;
  }
>({
  size: 'default',
  variant: 'default',
});

function ToggleGroup({
  className,
  variant,
  size,
  layout = 'segmented',
  density = 'default',
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  ToggleGroupVariantProps & {
    layout?: ToggleGroupLayout;
    density?: ToggleGroupDensity;
  }) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      className={cn(
        'group/toggle-group flex items-center justify-center rounded-[var(--toggle-group-radius,calc(var(--radius)_-_2px))] data-[variant=outline]:shadow-xs',
        variant === 'segmented' && segmentedTrack,
        layout === 'tiles' && 'grid gap-1 rounded-lg border bg-muted/40 p-1.5',
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size, layout, density }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  );
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  ToggleGroupVariantProps) {
  const context = React.useContext(ToggleGroupContext);
  const resolvedVariant = context.variant || variant;

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={resolvedVariant}
      data-size={context.size || size}
      className={cn(
        toggleVariants({
          variant: toToggleVariant(resolvedVariant),
          size: context.size || size,
        }),
        'min-w-0 shrink-0 rounded-[var(--toggle-radius,0px)] shadow-(--toggle-shadow,0_0_#0000) first:rounded-l-[var(--toggle-radius,calc(var(--radius)_-_2px))] last:rounded-r-[var(--toggle-radius,calc(var(--radius)_-_2px))] focus:z-10 focus-visible:z-10 data-[variant=outline]:border-l-0 data-[variant=outline]:first:border-l',
        context.layout === 'tiles' &&
          'rounded-md border border-transparent first:rounded-md last:rounded-md data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary',
        resolvedVariant === 'segmented' && segmentedThumb,
        context.density === 'compact' && 'px-1 text-xs',
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  );
}

export { ToggleGroup, ToggleGroupItem };
