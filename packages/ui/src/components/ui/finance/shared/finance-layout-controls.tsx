'use client';

import { cn } from '@tuturuuu/utils/format';
import { usePathname } from 'next/navigation';
import { useFinanceRoutePrefix } from '../finance-route-context';
import { FinanceNumbersVisibilityToggle } from './numbers-visibility-toggle';

interface FinanceLayoutControlsProps {
  className?: string;
}

export function FinanceLayoutControls({
  className,
}: FinanceLayoutControlsProps) {
  const prefix = useFinanceRoutePrefix();
  const pathname = usePathname() ?? '';
  // The Overview, at `/{wsId}{prefix}`, has this toggle in its own header.
  const page = pathname.split('/').filter(Boolean).slice(1).join('/');
  if (page === prefix.replace(/^\//u, '')) return null;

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
