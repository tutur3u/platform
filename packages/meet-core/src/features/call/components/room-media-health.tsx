'use client';
import { useQuery } from '@tanstack/react-query';
import { Activity, ChevronDown } from '@tuturuuu/icons';
import type { MeetRoomMediaQualitySummary } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { MeetStatGrid, MeetStatTile } from './connection/meet-stat-tile';
import { SettingsFigures } from './settings-figures';

type Range = MeetRoomMediaQualitySummary['sendKbps'];

const kbps = (range: Range) =>
  range ? `${range.p50} / ${range.p95} kbps` : '—';
const ms = (range: Range) => (range ? `${Math.round(range.p95)} ms` : '—');
const percent = (range: Range) =>
  range ? `${(range.p95 * 100).toFixed(1)}%` : '—';

/**
 * Anonymous room-wide media health for hosts: rates and counts only. It is
 * troubleshooting detail, so it starts collapsed behind a one-line summary.
 */
export function RoomMediaHealth({
  meetingId,
  read,
}: {
  meetingId: string;
  read: () => Promise<MeetRoomMediaQualitySummary>;
}) {
  const t = useTranslations('meet.call');
  const query = useQuery({
    queryKey: ['meet-room-media-health', meetingId],
    queryFn: read,
    refetchInterval: 15000,
    retry: false,
  });
  const data = query.data;
  const summary = query.isError
    ? t('room_media_health_unavailable')
    : !data
      ? t('room_media_health_loading')
      : !data.reporters
        ? t('room_media_health_empty')
        : t('room_media_health_summary', { count: data.reporters });
  return (
    <SettingsSection>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group flex w-full items-center gap-3 rounded-xl px-4 py-4 text-start outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring md:px-5"
          >
            <Activity aria-hidden className="size-4 text-muted-foreground" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-medium text-sm">
                {t('room_media_health')}
              </span>
              <span role="status" className="text-muted-foreground text-sm">
                {summary}
              </span>
            </span>
            <Badge variant="outline">{t('advanced')}</Badge>
            <ChevronDown
              aria-hidden
              className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            />
          </button>
        </CollapsibleTrigger>
        {data && data.reporters > 0 && (
          <CollapsibleContent asChild>
            <div className="grid gap-4 border-t px-4 py-4 md:px-5">
              <MeetStatGrid>
                <MeetStatTile
                  label={t('media_rtt_p95')}
                  value={ms(data.rttMs)}
                />
                <MeetStatTile
                  label={t('media_loss_p95')}
                  value={percent(data.recvLoss)}
                />
                <MeetStatTile
                  label={t('media_freezes_per_minute')}
                  value={
                    data.freezesPerMinute === null
                      ? '—'
                      : data.freezesPerMinute.toFixed(2)
                  }
                />
              </MeetStatGrid>
              <SettingsFigures
                rows={[
                  [t('reporting_devices'), data.reporters],
                  [t('media_camera_reporters'), data.cameraReporters],
                  [t('media_freeze_reporters'), data.freezeReporters],
                  [t('media_send_rate'), kbps(data.sendKbps)],
                  [t('media_receive_rate'), kbps(data.recvVideoKbps)],
                  [
                    t('media_layers'),
                    `${data.layers.high} / ${data.layers.mid} / ${data.layers.low}`,
                  ],
                  [t('media_over_entitlement'), data.overEntitlement],
                  [
                    t('media_limited_devices'),
                    t('media_limited_counts', {
                      cpu: data.cpuLimited,
                      audioOnly: data.audioOnly,
                      hidden: data.hidden,
                      thumbnails: data.smallMode,
                    }),
                  ],
                ]}
              />
            </div>
          </CollapsibleContent>
        )}
      </Collapsible>
    </SettingsSection>
  );
}
