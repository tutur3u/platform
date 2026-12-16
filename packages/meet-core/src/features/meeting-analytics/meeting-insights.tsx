'use client';

import { useQuery } from '@tanstack/react-query';
import {
  type MeetAnalyticsResponse,
  readMeetAnalytics,
} from '@tuturuuu/internal-api/meet-analytics';
import { Button } from '@tuturuuu/ui/button';
import { ChartBars } from '@tuturuuu/ui/chart-bars';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import { MeetingAiUsageSection } from '../meeting-ai-usage/meeting-ai-usage-section';
import { useMeetingTimeZone } from '../call/components/meeting-local-time';

export const meetAnalyticsKey = (meetingId: string) =>
  ['meet-analytics', meetingId] as const;

function Stat({ title, value }: { title: string; value: string }) {
  return (
    <SettingItemTab title={title} layout="compact">
      <span className="font-medium text-sm tabular-nums">{value}</span>
    </SettingItemTab>
  );
}

function Participants({
  participants,
}: {
  participants: MeetAnalyticsResponse['participants'];
}) {
  const t = useTranslations('meet.insights');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  if (participants.kind === 'not_recorded')
    return (
      <SettingsSection title={t('participants')}>
        <SettingsSectionMessage>{t('not_recorded')}</SettingsSectionMessage>
      </SettingsSection>
    );
  const time = (value: string | number) =>
    format.dateTime(new Date(value), {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    });
  return (
    <SettingsSection title={t('participants')}>
      <Stat title={t('peak')} value={format.number(participants.peak)} />
      <Stat title={t('people')} value={format.number(participants.people)} />
      {participants.points.length > 0 && (
        <SettingsSectionBlock>
          <ChartBars
            data={participants.points}
            xKey="at"
            stacked
            legend
            label={t('participants_chart')}
            series={[
              { key: 'members', label: t('members'), color: 'var(--chart-1)' },
              { key: 'guests', label: t('guests'), color: 'var(--chart-2)' },
            ]}
            tickFormatter={(value) => time(value)}
            labelFormatter={time}
            valueFormatter={(value) => format.number(value)}
          />
        </SettingsSectionBlock>
      )}
      {participants.truncated && (
        <SettingsSectionMessage>{t('truncated')}</SettingsSectionMessage>
      )}
    </SettingsSection>
  );
}

function Activities({
  activities,
}: {
  activities: MeetAnalyticsResponse['activities'];
}) {
  const t = useTranslations('meet.insights');
  const format = useFormatter();
  return (
    <SettingsSection title={t('activities')}>
      {activities.length === 0 ? (
        <SettingsSectionMessage>{t('no_activities')}</SettingsSectionMessage>
      ) : (
        activities.map((activity, index) => (
          <Stat
            key={`${activity.kind}-${activity.lastUsedAt}-${index}`}
            title={activity.title}
            value={format.relativeTime(new Date(activity.lastUsedAt))}
          />
        ))
      )}
    </SettingsSection>
  );
}

/**
 * The meeting's dashboard for hosts and room admins: who was here over
 * time, which activities ran, and what Mira used. Every number is an
 * aggregate; no participant name leaves the server.
 */
export function MeetingInsights({ meetingId }: { meetingId: string }) {
  const t = useTranslations('meet.insights');
  const analytics = useQuery({
    queryKey: meetAnalyticsKey(meetingId),
    queryFn: () => readMeetAnalytics(meetingId),
    retry: false,
    staleTime: 30_000,
  });
  return (
    <div className="space-y-6">
      {analytics.isPending ? (
        <SettingsSection title={t('participants')}>
          <LoadingRegion srLabel={t('loading')}>
            <Skeleton aria-hidden="true" className="h-40 w-full" />
          </LoadingRegion>
        </SettingsSection>
      ) : analytics.isError ? (
        <SettingsSection title={t('participants')}>
          <SettingsSectionMessage
            tone="error"
            role="alert"
            action={
              <Button
                type="button"
                variant="outline"
                onClick={() => void analytics.refetch()}
              >
                {t('retry')}
              </Button>
            }
          >
            {t('load_failed')}
          </SettingsSectionMessage>
        </SettingsSection>
      ) : (
        <>
          <Participants participants={analytics.data.participants} />
          <Activities activities={analytics.data.activities} />
        </>
      )}
      <MeetingAiUsageSection meetingId={meetingId} />
    </div>
  );
}
