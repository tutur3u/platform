'use client';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Loader2,
  Mic,
  Video,
  WifiOff,
} from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { MediaDiagnostics } from '../../lib/media-diagnostics';
import {
  connectionLatency,
  connectionQuality,
  QUALITY_TONE,
} from './connection-quality';
import { MeetStatGrid, MeetStatTile } from './meet-stat-tile';

const TONE_STYLES = {
  muted: 'bg-muted text-muted-foreground',
  good: 'bg-dynamic-green/10 text-dynamic-green',
  warning: 'bg-dynamic-yellow/10 text-dynamic-yellow',
  critical: 'bg-dynamic-red/10 text-dynamic-red',
} as const;

const TONE_ICONS = {
  muted: Loader2,
  good: CheckCircle2,
  warning: AlertTriangle,
  critical: WifiOff,
} as const;

function usePeerStatus() {
  const t = useTranslations('meet.call');
  return (value: string) =>
    t(
      value === 'connected' || value === 'open'
        ? 'connection_connected'
        : value === 'not_started'
          ? 'connection_not_started'
          : value === 'connecting' || value === 'new'
            ? 'connection_connecting'
            : 'connection_disconnected'
    );
}

/** The verdict first, then where media is flowing. */
export function ConnectionSummary({
  data,
}: {
  data?: MediaDiagnostics | null;
}) {
  const t = useTranslations('meet.call');
  const status = usePeerStatus();
  const quality = connectionQuality(data);
  const tone = QUALITY_TONE[quality];
  const ToneIcon = TONE_ICONS[tone];
  const latency = connectionLatency(data);
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3" role="status">
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center rounded-full',
            TONE_STYLES[tone]
          )}
        >
          <ToneIcon
            aria-hidden
            className={cn(
              'size-5',
              tone === 'muted' && 'animate-spin motion-reduce:animate-none'
            )}
          />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <p className="font-semibold text-base">
            {t(`connection_quality.${quality}`)}
          </p>
          <p className="text-muted-foreground text-sm">
            {tone === 'critical' && latency === null
              ? t('connection_hint')
              : latency !== null
                ? t('connection_latency', { milliseconds: latency })
                : t('connection_quality.no_media')}
          </p>
        </div>
      </div>
      <MeetStatGrid>
        <MeetStatTile
          icon={<Cloud />}
          label={t('meeting_cloud')}
          value={status(data?.signaling ?? 'connecting')}
        />
        {(['publisher', 'subscriber'] as const).map((direction) => {
          const peer = data?.[direction];
          const Icon = direction === 'publisher' ? ArrowUp : ArrowDown;
          return (
            <MeetStatTile
              key={direction}
              icon={<Icon />}
              label={t(direction === 'publisher' ? 'sending' : 'receiving')}
              value={status(peer?.state ?? 'not_started')}
              detail={
                peer?.statsUnavailable
                  ? t('connection_stats_unavailable')
                  : (['audio', 'video'] as const).map((kind) => {
                      const packets =
                        peer?.streams
                          .filter((stream) => stream.kind === kind)
                          .reduce((sum, stream) => sum + stream.packets, 0) ??
                        0;
                      const MediaIcon = kind === 'audio' ? Mic : Video;
                      return (
                        <span
                          key={kind}
                          className="flex items-center gap-1"
                          title={t('connection_packets', { count: packets })}
                        >
                          <MediaIcon aria-hidden className="size-3.5" />
                          {packets.toLocaleString()}
                        </span>
                      );
                    })
              }
            />
          );
        })}
      </MeetStatGrid>
    </div>
  );
}
