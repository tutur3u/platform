import { cn } from '@tuturuuu/utils/format';
import type * as React from 'react';
import { fieldFocusClassName } from './field-focus';

type InputProps = React.ComponentProps<'input'> & {
  /** Decorative leading icon drawn inside the field. */
  startAdornment?: React.ReactNode;
};

function Input({ className, type, startAdornment, ...props }: InputProps) {
  const field = (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'flex h-9 w-full min-w-0 rounded-[var(--field-radius,calc(var(--radius)_-_2px))] border border-(--field-stroke) bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow,border-color] selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:font-medium file:text-foreground file:text-sm placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive/60 md:text-sm dark:aria-invalid:border-destructive',
        fieldFocusClassName,
        startAdornment ? 'ps-9' : undefined,
        className
      )}
      {...props}
    />
  );
  if (!startAdornment) return field;
  return (
    <div
      data-slot="input-adornment"
      className="relative flex w-full min-w-0 items-center"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute start-3 flex items-center text-muted-foreground [&_svg:not([class*='size-'])]:size-4"
      >
        {startAdornment}
      </span>
      {field}
    </div>
  );
}

export { Input, type InputProps };
