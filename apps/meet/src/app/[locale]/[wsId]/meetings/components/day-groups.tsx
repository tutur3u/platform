'use client';

import { useLocale, useTranslations } from 'next-intl';
import { MeetingRow } from './meeting-row';
import { isMeetingInProgress } from '@/lib/meeting-schedule/meeting-window';
import { formatDay } from './meeting-time';
import {
  dayKey,
  meetingStart,
  type PastDay,
  type UpcomingDay,
} from './section-rules';
import type { MeetingManagement, ScheduledMeeting } from './types';

function startsOn(meeting: ScheduledMeeting, timeZone: string) {
  const start = meetingStart(meeting);
  return start ? dayKey(start, timeZone) : null;
}

/** Upcoming meetings under one header per calendar day, soonest first. */
export function UpcomingDayGroups({
  groups,
  now,
  timeZone,
  accountId,
  wsId,
  management,
}: {
  groups: UpcomingDay[];
  now: string;
  timeZone: string;
  accountId: string;
  wsId: string;
  management: MeetingManagement;
}) {
  const t = useTranslations('meet.meetings');
  const locale = useLocale();
  const nowMs = Date.parse(now);
  return (
    <>
      {groups.map((group) => (
        <div className="border-t first:border-t-0" key={group.key}>
          <h3 className="border-b bg-muted/40 px-4 py-1.5 font-medium text-muted-foreground text-xs md:px-5">
            {group.relative
              ? t(group.relative)
              : formatDay(group.anchor, locale, timeZone)}
          </h3>
          <ul className="divide-y">
            {group.meetings.map((meeting) => (
              <MeetingRow
                accountId={accountId}
                inProgress={isMeetingInProgress(meeting, nowMs)}
                key={meeting.id}
                management={management}
                meeting={meeting}
                timeZone={timeZone}
                // A meeting listed under a day it did not start on shows its
                // start date.
                withDate={startsOn(meeting, timeZone) !== group.key}
                wsId={wsId}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * Past meetings under one header per calendar day. The day header carries the
 * date, so rows show only the time of day.
 */
export function PastDayGroups({
  groups,
  now,
  timeZone,
  accountId,
  wsId,
  management,
}: {
  groups: PastDay[];
  now: string;
  timeZone: string;
  accountId: string;
  wsId: string;
  management: MeetingManagement;
}) {
  const t = useTranslations('meet.meetings');
  const locale = useLocale();
  const yearIn = (value: string) =>
    new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(
      new Date(value)
    );
  const currentYear = yearIn(now);
  return (
    <>
      {groups.map((group) => (
        <div className="border-t first:border-t-0" key={group.key}>
          <h3 className="border-b bg-muted/40 px-4 py-1.5 font-medium text-muted-foreground text-xs md:px-5">
            {group.anchor === null
              ? t('no_time')
              : group.relative
                ? t(group.relative)
                : formatDay(
                    group.anchor,
                    locale,
                    timeZone,
                    yearIn(group.anchor) !== currentYear
                  )}
          </h3>
          <ul className="divide-y">
            {group.meetings.map((meeting) => (
              <MeetingRow
                accountId={accountId}
                compactAction
                key={meeting.id}
                management={management}
                meeting={meeting}
                timeZone={timeZone}
                withDate={false}
                wsId={wsId}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
