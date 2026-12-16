'use client';
import { Clock3, Eye, Mic, Timer } from '@tuturuuu/icons';
import type { getMeetRoomCosts } from '@tuturuuu/internal-api';
import { useFormatter, useTranslations } from 'next-intl';
import { MeetStatGrid, MeetStatTile } from './connection/meet-stat-tile';
import { useMeetingTimeZone } from './meeting-local-time';

type Budget = NonNullable<
  Awaited<ReturnType<typeof getMeetRoomCosts>>['budget']
>;

/** The host plan's room limits and the participant time used against them. */
export function RoomPlanLimits({ budget }: { budget?: Budget }) {
  const t = useTranslations('meet.call');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  return (
    <div className="grid gap-3">
      <h4 className="font-medium text-sm">{t('plan_limits')}</h4>
      {budget && (
        <MeetStatGrid className="sm:grid-cols-2 lg:grid-cols-4">
          <MeetStatTile
            icon={<Timer />}
            label={t('participant_minutes_label')}
            value={(budget.participantMilliseconds / 60000).toFixed(1)}
          />
          <MeetStatTile
            icon={<Clock3 />}
            label={t('room_ends')}
            value={format.dateTime(budget.expiresAt, {
              timeStyle: 'short',
              timeZone,
            })}
          />
          <MeetStatTile
            icon={<Mic />}
            label={t('plan_speakers')}
            value={budget.maxPublishers.toLocaleString()}
          />
          <MeetStatTile
            icon={<Eye />}
            label={t('plan_viewers')}
            value={budget.maxViewers.toLocaleString()}
          />
        </MeetStatGrid>
      )}
      <p className="text-muted-foreground text-xs">
        {t('resource_limits_hint')}
      </p>
      {budget?.historicalUsageUnknown && (
        <p role="status" className="text-muted-foreground text-xs">
          {t('historical_usage_unknown')}
        </p>
      )}
    </div>
  );
}
