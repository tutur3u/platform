'use client';

import { cn } from '@tuturuuu/utils/format';
import type { MouseEvent, ReactNode } from 'react';

/**
 * One control of the call bar with its short caption underneath, the way the
 * bar reads from `2xl` up. Below `2xl` the caption hides and the control keeps
 * its accessible name and tooltip. The caption is a visual echo of that name,
 * so screen readers skip it; a pointer press on it activates the control.
 */
export function CallBarItem({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const forward = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    if (target.closest('button, a, [role="button"]')) return;
    event.currentTarget.querySelector<HTMLElement>('button')?.click();
  };
  return (
    // The caption is decorative; the control inside owns keyboard access.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className={cn(
        // A control that renders nothing takes no slot and no caption.
        'flex shrink-0 flex-col items-center gap-1 not-has-[button]:hidden 2xl:min-w-14',
        className
      )}
      data-slot="call-bar-item"
      onClick={forward}
    >
      {children}
      <span
        aria-hidden="true"
        className="hidden max-w-18 cursor-default select-none truncate text-center text-muted-foreground text-xs leading-none 2xl:block"
      >
        {label}
      </span>
    </div>
  );
}

/** A thin rule between groups of the call bar, from `sm` up. */
export function CallBarDivider() {
  return (
    <div
      aria-hidden="true"
      data-slot="call-bar-divider"
      className="hidden h-6 w-px shrink-0 self-center bg-border sm:block 2xl:mb-4"
    />
  );
}
