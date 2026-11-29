import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';

/** One figure in a settings card: a quiet label, the value, then detail. */
export function MeetStatTile({
  icon,
  label,
  value,
  detail,
  className,
}: {
  icon?: ReactNode;
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="meet-stat-tile"
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-lg border bg-background p-3',
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
        {icon && <span className="shrink-0 [&_svg]:size-3.5">{icon}</span>}
        <span className="truncate">{label}</span>
      </div>
      <div className="truncate font-semibold text-base text-foreground tabular-nums">
        {value}
      </div>
      {detail && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs tabular-nums">
          {detail}
        </div>
      )}
    </div>
  );
}

/** Tiles that wrap from one to `columns` per row as the card widens. */
export function MeetStatGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-2 min-[28rem]:grid-cols-2 sm:grid-cols-3',
        className
      )}
    >
      {children}
    </div>
  );
}
