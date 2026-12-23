import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';

/** One labelled value inside a `dl`. */
export function FactRow({
  children,
  label,
  strong = false,
}: {
  children: ReactNode;
  label: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'text-right tabular-nums',
          strong ? 'font-bold' : 'font-medium'
        )}
      >
        {children}
      </dd>
    </div>
  );
}
