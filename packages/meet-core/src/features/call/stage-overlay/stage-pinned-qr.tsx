'use client';

import { PinOff } from '@tuturuuu/icons';
import {
  formatClassTimer,
  type MeetRoomSettings,
  meetJoinQrHidesAt,
} from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useCallShortJoinLink } from '../components/call-short-link-context';
import type { JoinQrPatch } from '../components/join-qr-controls';
import { JoinQrPinMenu } from '../components/join-qr-pin-menu';
import { JoinQrCode } from '../components/stage-join-qr';
import { buildJoinUrl } from '../lib/room-code';

/** The join link as people type it: no scheme, no trailing slash. */
export function shortJoinLink(url: string) {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

/**
 * Time left before a timed pin hides, counted down on this device from the
 * room's deadline; null for a pin that stays. It never asks the room.
 */
function usePinTimeLeft(settings: MeetRoomSettings, skew: number) {
  const hidesAt = meetJoinQrHidesAt(settings);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (hidesAt === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hidesAt]);
  return hidesAt === null ? null : Math.max(0, hidesAt - (now + skew));
}

/**
 * The join QR pinned to everyone's stage by a host or co-host, with its
 * short link, at the placement they chose. Managers change or unpin it right
 * here; it ends on its own when its auto-hide passes.
 */
export function StagePinnedQr({
  meetingId,
  origin,
  settings,
  clockSkew = 0,
  onSettings,
}: {
  meetingId: string;
  origin: string;
  settings: MeetRoomSettings;
  clockSkew?: number;
  /** Present for hosts and co-hosts. */
  onSettings?: (patch: JoinQrPatch) => void;
}) {
  const t = useTranslations('meet.call.join_qr');
  const shortLink = useCallShortJoinLink();
  const url = shortLink?.url ?? buildJoinUrl(origin, meetingId);
  const left = usePinTimeLeft(settings, clockSkew);
  const center = settings.joinQrPlacement === 'center';
  return (
    <figure
      className={cn(
        'grid gap-2 rounded-2xl border bg-background/95 p-3 shadow-lg backdrop-blur',
        center ? 'w-60 sm:w-80' : 'w-40 sm:w-52 lg:w-60'
      )}
      data-slot="stage-pinned-qr"
    >
      <JoinQrCode url={url} size={256} fluid />
      <figcaption className="grid min-w-0 gap-0.5">
        <div className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 flex-1 truncate font-semibold text-sm sm:text-base">
            {t('pinned_title')}
          </span>
          {onSettings && (
            <>
              <JoinQrPinMenu settings={settings} onChange={onSettings} />
              <Button
                aria-label={t('unpin')}
                className="size-7 shrink-0 pointer-coarse:size-11"
                shape="pill"
                onClick={() => onSettings({ joinQrPinned: false })}
                size="icon"
                type="button"
                variant="ghost"
              >
                <PinOff className="size-4" />
              </Button>
            </>
          )}
        </div>
        <span
          className={cn(
            'break-all font-mono text-muted-foreground',
            center ? 'text-sm' : 'text-xs'
          )}
        >
          {shortJoinLink(url)}
        </span>
        {left !== null && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {t('hides_in', { time: formatClassTimer(left) })}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
