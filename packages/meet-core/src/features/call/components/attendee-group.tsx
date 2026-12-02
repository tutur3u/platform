'use client';
import type { ComponentType, ReactNode } from 'react';
import { ParticipantGroupHeader } from './participant-group-header';

/** One roster group: its heading with a count, then its rows. */
export function AttendeeGroup({
  id,
  icon,
  label,
  count,
  children,
}: {
  id: string;
  icon?: ComponentType<{ className?: string }>;
  label: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="grid gap-1">
      <ParticipantGroupHeader id={id} icon={icon} label={label} count={count} />
      <ul className="grid gap-0.5">{children}</ul>
    </section>
  );
}

/** A centred line in place of rows: empty, alone, or no search match. */
export function RosterNotice({
  status = false,
  children,
}: {
  /** Announce it, for results that change as someone types. */
  status?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      role={status ? 'status' : undefined}
      className="px-2 py-4 text-center text-muted-foreground text-sm"
    >
      {children}
    </p>
  );
}
