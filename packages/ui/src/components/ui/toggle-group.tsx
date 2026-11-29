'use client';

import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { cn } from '@tuturuuu/utils/format';
import type { VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { toggleVariants } from './toggle';

type ToggleGroupLayout = 'segmented' | 'tiles';
type ToggleGroupDensity = 'default' | 'compact';

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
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
  VariantProps<typeof toggleVariants> & {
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
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext);

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        'min-w-0 shrink-0 rounded-[var(--toggle-radius,0px)] shadow-(--toggle-shadow,0_0_#0000) first:rounded-l-[var(--toggle-radius,calc(var(--radius)_-_2px))] last:rounded-r-[var(--toggle-radius,calc(var(--radius)_-_2px))] focus:z-10 focus-visible:z-10 data-[variant=outline]:border-l-0 data-[variant=outline]:first:border-l',
        context.layout === 'tiles' &&
          'rounded-md border border-transparent first:rounded-md last:rounded-md data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary',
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
