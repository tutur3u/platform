import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';

export type SettingsFigureRow = readonly [
  label: string,
  value: ReactNode,
  options?: { mono?: boolean; muted?: boolean },
];

/** A labelled list of figures, one hairline-divided row each. */
export function SettingsFigures({
  rows,
  className,
}: {
  rows: readonly SettingsFigureRow[];
  className?: string;
}) {
  return (
    <dl
      className={cn(
        'divide-y rounded-lg border bg-background text-sm',
        className
      )}
    >
      {rows.map(([label, value, options]) => (
        <div
          key={label}
          className="flex items-baseline justify-between gap-4 px-3 py-2"
        >
          <dt className="min-w-0 text-muted-foreground">{label}</dt>
          <dd
            className={cn(
              'min-w-0 text-end tabular-nums',
              options?.mono && 'font-mono',
              options?.muted && 'text-muted-foreground'
            )}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
