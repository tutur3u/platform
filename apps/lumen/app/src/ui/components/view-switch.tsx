import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import { slides } from '../lib/sliding-mark';

/** Ways to look at the same page, one of them chosen. */
export function ViewSwitch<T extends string>({ label, options, value, onChange, onPoint, disabled }: {
  /** What is chosen here, for screen readers. */
  label: string; options: readonly { value: T; label: string; icon?: ReactNode }[]; value: T; onChange: (value: T) => void; disabled?: boolean;
  /** The option under the pointer or the keyboard, before it is chosen. */
  onPoint?: (value?: T) => void;
}) {
  return (
    <div ref={slides} role="group" aria-label={label} data-segments="" className="flex w-fit max-w-full flex-wrap bg-muted"
      onPointerLeave={() => onPoint?.()} onBlur={() => onPoint?.()}>
      {options.map((option) => (
        <Button key={option.value} type="button" size="sm" variant={value === option.value ? 'outline' : 'ghost'} aria-pressed={value === option.value}
          disabled={disabled} onPointerEnter={() => onPoint?.(option.value)} onFocus={() => onPoint?.(option.value)}
          onClick={() => onChange(option.value)}>{option.icon}{option.label}</Button>
      ))}
    </div>
  );
}
