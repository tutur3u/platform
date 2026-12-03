'use client';
import { CalendarDays, Loader2, PhoneOff } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { MeetingLocalTime } from './meeting-local-time';

/**
 * The recap's single page header: room status, the meeting name as the page
 * title, its facts, and the actions. Actions sit beside the title on wide
 * screens and under it on phones.
 */
export function EndedRecapHeader({
  meetingName,
  status,
  hint,
  startedAt,
  facts,
  saving,
  actions,
  more,
}: {
  meetingName: string;
  /** "This meeting has ended" or "You left the meeting". */
  status: string;
  hint?: string;
  startedAt?: string | null;
  facts?: ReactNode;
  saving: boolean;
  /** The primary action first, then secondary ones. */
  actions: ReactNode;
  /** The quiet overflow menu after the actions. */
  more?: ReactNode;
}) {
  const t = useTranslations('meet.call');
  return (
    <header
      aria-labelledby="meet-ended-title"
      className="grid gap-5 border-b pb-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:gap-8"
    >
      <div className="grid min-w-0 gap-3">
        <p className="inline-flex items-center gap-2 text-muted-foreground text-sm">
          <PhoneOff aria-hidden="true" className="size-4" />
          <span id="meet-ended-status">{status}</span>
        </p>
        <h1
          id="meet-ended-title"
          aria-describedby="meet-ended-status"
          className="text-balance break-words font-semibold text-2xl tracking-tight sm:text-3xl"
        >
          {meetingName}
        </h1>
        {(startedAt || facts) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground text-sm">
            {startedAt && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays aria-hidden="true" className="size-4" />
                <MeetingLocalTime value={startedAt} pattern="PPP p" />
              </span>
            )}
            {facts}
          </div>
        )}
        {hint && (
          <p className="text-pretty text-muted-foreground text-sm">{hint}</p>
        )}
        {saving && (
          <p role="status" className="inline-flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            {t('saving_notes')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        {actions}
        {more}
      </div>
    </header>
  );
}
