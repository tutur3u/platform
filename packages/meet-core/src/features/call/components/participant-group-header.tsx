'use client';
import type { ReactNode } from 'react';

/** A roster group's heading with its count and optional bulk actions. */
export function ParticipantGroupHeader({
  id,
  label,
  count,
  children,
}: {
  id: string;
  label: string;
  count: number;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-2 px-2 pt-2">
      <h3
        id={id}
        className="flex flex-1 items-center gap-1.5 font-semibold text-muted-foreground text-xs"
      >
        {label}
        <span className="rounded-full bg-muted px-1.5 font-medium tabular-nums">
          {count}
        </span>
      </h3>
      {children && <div className="flex flex-wrap gap-1.5">{children}</div>}
    </div>
  );
}
