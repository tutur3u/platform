'use client';

import { Slot } from '@radix-ui/react-slot';
import { cn } from '@tuturuuu/utils/format';
import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[color,box-shadow] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0 ring-ring/10 dark:ring-ring/20 dark:outline-ring/40 outline-ring/50 focus-visible:ring-4 focus-visible:outline-1 aria-invalid:focus-visible:ring-0",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90',
        destructive:
          'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90',
        outline:
          'border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground',
        secondary:
          'bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        muted:
          'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        xs: 'h-8 rounded-md has-[>svg]:px-2',
        sm: 'h-8 rounded-md px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        // A full-width call to action on focused auth and handoff screens.
        cta: 'h-12 rounded-md px-6 font-bold has-[>svg]:px-4',
        // An inline disclosure inside dense text, such as a folded chat answer.
        compact: 'h-7 gap-1 rounded-md px-2 text-xs has-[>svg]:px-2.5',
        icon: 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

type ButtonVariant = NonNullable<
  VariantProps<typeof buttonVariants>['variant']
>;

/*
  Classes a data-slot="button" element adds over buttonVariants(): radius,
  motion and the outline stroke read the design variables (classic defaults
  in globals.css; Sorbet sets them). Unset, each falls back to the classic
  value. Elements styled with buttonVariants() alone keep the classic look.
*/
function buttonSlotClassName(variant?: ButtonVariant | null) {
  return cn(
    'rounded-[var(--button-radius,calc(var(--radius)_-_2px))] transition-(--control-transition) duration-(--control-duration) ease-(--control-ease)',
    variant === 'outline' && 'border-(--field-stroke)'
  );
}

function Button({
  className,
  variant,
  size,
  asChild = false,
  shape,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    shape?: 'pill';
  }) {
  const classNames = cn(
    buttonVariants({ variant, size }),
    buttonSlotClassName(variant),
    shape === 'pill' && 'rounded-full',
    className
  );

  if (asChild) {
    return (
      <Slot
        data-slot="button"
        data-variant={variant ?? 'default'}
        data-size={size ?? 'default'}
        className={classNames}
        {...(props as React.ComponentProps<typeof Slot>)}
      />
    );
  }

  return (
    <button
      data-slot="button"
      data-variant={variant ?? 'default'}
      data-size={size ?? 'default'}
      className={classNames}
      {...props}
    />
  );
}

type ButtonProps = React.ComponentProps<typeof Button>;

export type { ButtonProps };
export { Button, buttonSlotClassName, buttonVariants };
