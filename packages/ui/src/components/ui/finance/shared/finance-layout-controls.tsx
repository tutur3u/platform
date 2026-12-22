'use client';

import { cn } from '@tuturuuu/utils/format';
import { FinanceNumbersVisibilityToggle } from './numbers-visibility-toggle';

interface FinanceLayoutControlsProps {
  className?: string;
  financePrefix?: string;
}

export function FinanceLayoutControls({
  className,
}: FinanceLayoutControlsProps) {
  return (
    <div
      className={cn(
        'mb-4 flex flex-wrap items-center justify-end gap-2',
        className
      )}
    >
      <FinanceNumbersVisibilityToggle />
    </div>
  );
}
