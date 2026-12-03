'use client';

import { cn } from '@tuturuuu/utils/format';
import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { Button } from './button';

/*
  A split control drawn as one pill: the group owns the fill, the single outer
  stroke and the shadow, and joined items draw only a hairline divider between
  them. Items carry no border, radius or shadow of their own, so no edge is
  ever doubled at a seam. The outline stroke reads --field-stroke, which
  Sorbet raises for outline groups as it does for outline buttons.
*/
const buttonGroupVariants = cva(
  'isolate inline-flex h-8 items-stretch divide-x rounded-full',
  {
    variants: {
      variant: {
        default:
          'divide-primary-foreground/25 bg-primary text-primary-foreground shadow-sm',
        outline:
          'divide-(--field-stroke) border border-(--field-stroke) bg-background shadow-xs',
      },
    },
    defaultVariants: { variant: 'outline' },
  }
);

type ButtonGroupVariant = NonNullable<
  VariantProps<typeof buttonGroupVariants>['variant']
>;

function ButtonGroup({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof buttonGroupVariants>) {
  return (
    <div
      role="group"
      data-slot="button-group"
      data-variant={variant ?? 'outline'}
      className={cn(buttonGroupVariants({ variant }), className)}
      {...props}
    />
  );
}

/*
  One joined segment. It inherits the group's fill: a default group's items
  keep the primary hover, an outline group's items take the ghost hover. The
  outer corners follow the pill; inner corners stay square against the divider.
*/
function ButtonGroupItem({
  className,
  groupVariant = 'outline',
  icon = false,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'variant' | 'size' | 'shape'> & {
  groupVariant?: ButtonGroupVariant;
  /** A square icon segment, such as a split menu trigger. */
  icon?: boolean;
}) {
  return (
    <Button
      data-button-group-item=""
      variant={groupVariant === 'default' ? 'default' : 'ghost'}
      size="sm"
      className={cn(
        'h-full rounded-none shadow-none first:rounded-l-full last:rounded-r-full focus-visible:z-10',
        icon && 'w-9 px-0 has-[>svg]:px-0',
        className
      )}
      {...props}
    />
  );
}

export { ButtonGroup, ButtonGroupItem, buttonGroupVariants };
