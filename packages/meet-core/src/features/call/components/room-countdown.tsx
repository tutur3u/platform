'use client';

import { Clock3 } from '@tuturuuu/icons';
import { formatClassTimer } from '@tuturuuu/realtime/meet';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { useMeetingTimeZone } from './meeting-local-time';

/** The ring counts down the time available when this device joins the room. */
export function countdownState(deadline: number, started: number, now: number) {
  const remaining = Math.max(0, deadline - now);
  const total = Math.max(1, deadline - started);
  return { remaining, fraction: Math.min(1, remaining / total) };
}

/** Hover/focus for a tooltip; tap/click for the same details on touch devices. */
export function RoomCountdown({
  expiresAt,
  align = 'end',
  compact = false,
}: {
  expiresAt?: string;
  align?: 'start' | 'end';
  compact?: boolean;
}) {
  const t = useTranslations('meet.call');
  const format = useFormatter();
  const timeZone = useMeetingTimeZone();
  const [clock, setClock] = useState<{ started: number; now: number } | null>(
    null
  );
  const deadline = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const started = Date.now();
    setClock({ started, now: started });
    const timer = setInterval(
      () => setClock({ started, now: Date.now() }),
      1000
    );
    return () => clearInterval(timer);
  }, [deadline]);
  if (!Number.isFinite(deadline)) return null;
  const { remaining, fraction } = clock
    ? countdownState(deadline, clock.started, clock.now)
    : { remaining: null, fraction: 1 };
  const isCritical = remaining !== null && remaining <= 60_000;
  const isWarning = !isCritical && remaining !== null && remaining <= 300_000;
  // On a phone the header keeps the ring alone while an hour or more remains,
  // so the meeting title keeps its room; the popover still reads the time.
  const ringOnly = compact && (remaining === null || remaining >= 3_600_000);
  const minutes = remaining === null ? 0 : Math.ceil(remaining / 60_000);
  const time =
    minutes >= 60
      ? t('room_time_hours', {
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60,
        })
      : remaining !== null && remaining > 0 && remaining < 60_000
        ? t('room_time_seconds', { seconds: Math.ceil(remaining / 1000) })
        : minutes > 0
          ? t('room_time_minutes', { minutes })
          : t('room_time_expired');
  const label = remaining === null ? t('room_time_limit') : time;
  const compactTime =
    remaining === null ? '--:--' : formatClassTimer(remaining);
  const deadlineLabel = t('room_deadline', {
    time: timeZone
      ? format.dateTime(new Date(deadline), {
          timeZone,
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        })
      : '—',
  });
  const details = (
    <div className="space-y-1 text-sm">
      <p className="font-medium">{label}</p>
      <p className="text-xs opacity-80">{deadlineLabel}</p>
    </div>
  );
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              aria-label={t('room_time_action')}
              className={cn(
                'inline-flex h-full shrink-0 items-center rounded-full font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                compact
                  ? 'gap-1.5 px-2 text-xs pointer-coarse:gap-2 pointer-coarse:px-2.5 pointer-coarse:text-sm'
                  : 'gap-2 px-2.5 text-sm',
                isCritical
                  ? 'bg-dynamic-red/10 text-dynamic-red hover:bg-dynamic-red/15 data-[state=open]:bg-dynamic-red/15'
                  : isWarning
                    ? 'bg-dynamic-orange/10 text-dynamic-orange hover:bg-dynamic-orange/15 data-[state=open]:bg-dynamic-orange/15'
                    : 'text-foreground hover:bg-accent data-[state=open]:bg-accent'
              )}
              data-slot="room-countdown"
              data-urgency={
                isCritical ? 'critical' : isWarning ? 'warning' : 'normal'
              }
              type="button"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'relative grid shrink-0 place-items-center',
                  compact ? 'size-5 pointer-coarse:size-6' : 'size-6'
                )}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="absolute inset-0 size-full -rotate-90"
                  aria-hidden="true"
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="opacity-20"
                  />
                  <circle
                    cx="12"
                    cy="12"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    pathLength="100"
                    strokeDasharray="100"
                    strokeDashoffset={100 * (1 - fraction)}
                    strokeLinecap="round"
                  />
                </svg>
                <Clock3
                  className={cn(
                    compact ? 'size-2.5 pointer-coarse:size-3' : 'size-3'
                  )}
                  aria-hidden="true"
                />
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'tracking-tight tabular-nums',
                  ringOnly && 'max-sm:hidden'
                )}
              >
                {compactTime}
              </span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{details}</TooltipContent>
      </Tooltip>
      <PopoverContent align={align} className="w-auto max-w-xs">
        {details}
      </PopoverContent>
    </Popover>
  );
}
