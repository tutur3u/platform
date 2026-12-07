'use client';

import { Calendar, ChevronRight, ExternalLink } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { PastDayGroups, UpcomingDayGroups } from './day-groups';
import { MeetingRow } from './meeting-row';
import { groupPastByDay, groupUpcomingByDay } from './section-rules';
import { calendarHomeHref } from './upcoming-section';
import type { MeetingManagement } from './types';
import type { AllMeetingsTab, WorkspaceMeetingGroup } from './workspace-groups';

/** The group's label: Personal is named by the product, others by the workspace. */
export function useWorkspaceLabel() {
  const t = useTranslations('meet.meetings');
  return (workspace: WorkspaceMeetingGroup['workspace']) =>
    workspace.personal
      ? t('personal_workspace')
      : workspace.name?.trim() || t('workspace_unnamed');
}

/**
 * One workspace's meetings behind a disclosure. Every row acts on this
 * workspace, so its calendar link and its edit and delete target it.
 */
export function WorkspaceMeetingsSection({
  group,
  tab,
  accountId,
  management,
  timeZone,
  now,
}: {
  group: WorkspaceMeetingGroup;
  tab: AllMeetingsTab;
  accountId: string;
  management: MeetingManagement;
  timeZone: string | undefined;
  now: string;
}) {
  const t = useTranslations('meet.meetings');
  const label = useWorkspaceLabel()(group.workspace);
  const panelId = useId();
  const [expanded, setExpanded] = useState(true);
  const wsId = group.workspace.id;
  const { meetings } = group;
  const hasCalendar =
    tab === 'upcoming' && meetings.some((meeting) => meeting.calendar);
  return (
    <section aria-labelledby={`${panelId}-heading`} className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-semibold text-base tracking-tight">
          <button
            aria-controls={panelId}
            aria-expanded={expanded}
            className="-mx-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            id={`${panelId}-heading`}
            onClick={() => setExpanded((value) => !value)}
            type="button"
          >
            <ChevronRight
              aria-hidden
              className={cn(
                'size-4 text-muted-foreground transition-transform motion-reduce:transition-none',
                expanded && 'rotate-90'
              )}
            />
            {label}
            <span className="font-normal text-muted-foreground text-sm tabular-nums">
              {meetings.length}
            </span>
          </button>
        </h2>
        {hasCalendar && (
          <a
            className="inline-flex items-center gap-1 rounded-sm font-medium text-foreground text-xs underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={calendarHomeHref(wsId)}
            rel="noreferrer"
            target="_blank"
          >
            <Calendar aria-hidden className="size-4" />
            {t('open_calendar')}
            <ExternalLink aria-hidden className="size-4" />
          </a>
        )}
      </div>
      {expanded && (
        <div className="overflow-hidden rounded-xl border bg-card" id={panelId}>
          {timeZone ? (
            tab === 'upcoming' ? (
              <UpcomingDayGroups
                accountId={accountId}
                groups={groupUpcomingByDay(meetings, timeZone, now)}
                management={management}
                now={now}
                timeZone={timeZone}
                wsId={wsId}
              />
            ) : (
              <PastDayGroups
                accountId={accountId}
                groups={groupPastByDay(meetings, timeZone, now)}
                management={management}
                now={now}
                timeZone={timeZone}
                wsId={wsId}
              />
            )
          ) : (
            <ul className="divide-y">
              {meetings.map((meeting) => (
                <MeetingRow
                  accountId={accountId}
                  compactAction={tab === 'past'}
                  key={meeting.id}
                  management={management}
                  meeting={meeting}
                  timeZone={undefined}
                  withDate
                  wsId={wsId}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
