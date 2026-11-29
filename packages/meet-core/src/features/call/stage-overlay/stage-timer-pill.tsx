'use client';

import { Clock3, Pause } from '@tuturuuu/icons';
import { formatClassTimer } from '@tuturuuu/realtime/meet';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { CSSProperties } from 'react';
import {
  type ClassTimer,
  type ClassTimerUrgency,
  classTimerLeftPercent,
  classTimerUrgency,
  useClassTimerRemaining,
} from '../components/class-timer-clock';
import { CLASS_TIMER_TONE } from '../components/class-timer-display';

const FRAME: Record<ClassTimerUrgency, string> = {
  calm: 'border-border',
  warning: 'border-dynamic-orange/60 ring-2 ring-dynamic-orange/20',
  critical: 'border-dynamic-red/70 ring-2 ring-dynamic-red/30',
  paused: 'border-border border-dashed',
  ended: 'border-dynamic-red ring-4 ring-dynamic-red/25',
};

/**
 * The room timer, large over the stage for everyone: over the call and any
 * open activity. It turns to a warning in the last minute, to critical in the
 * last ten seconds, and rings briefly when time is up. Each client counts
 * down from the room's end time, so it never needs a tick from the room. It
 * is not a live region; the header's status announces changes once.
 */
export function StageTimerPill({
  timer,
  clockSkew = 0,
}: {
  timer: ClassTimer;
  clockSkew?: number;
}) {
  const t = useTranslations('meet.call');
  const { remaining, ended } = useClassTimerRemaining(timer, clockSkew);
  const left = remaining ?? 0;
  const urgency = classTimerUrgency({
    status: timer.status,
    remaining: left,
    durationMs: timer.durationMs,
    ended,
  });
  const tone = CLASS_TIMER_TONE[urgency];
  const Icon = urgency === 'paused' ? Pause : Clock3;
  return (
    <div
      className={cn(
        'relative inline-flex h-12 items-center gap-2 overflow-hidden rounded-full border bg-background/90 pr-5 pl-4 shadow-lg backdrop-blur sm:h-14 sm:pr-6',
        FRAME[urgency],
        tone.text,
        urgency === 'critical' && 'motion-safe:animate-pulse'
      )}
      data-slot="stage-timer"
      data-urgency={urgency}
      title={`${t('class_timer')} · ${
        ended
          ? t('class_timer_ended')
          : t('class_timer_remaining', { time: formatClassTimer(left) })
      }`}
    >
      {/* The end cue: a ring that pulses out a few times, then rests. */}
      {urgency === 'ended' && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border-2 border-dynamic-red motion-safe:animate-(--animate-ping-thrice)"
        />
      )}
      <Icon aria-hidden="true" className="size-5 shrink-0 sm:size-6" />
      <span className="sr-only">{t('class_timer')}: </span>
      <span className="font-mono font-semibold text-2xl tabular-nums leading-none sm:text-3xl">
        {ended ? t('class_timer_ended') : formatClassTimer(left)}
      </span>
      {urgency === 'paused' && (
        <span className="font-medium text-sm">{t('class_timer_paused')}</span>
      )}
      {!ended && (
        <span
          aria-hidden="true"
          className="absolute inset-x-4 bottom-1 h-0.5 overflow-hidden rounded-full bg-muted"
        >
          <span
            className={cn(
              'block h-full w-(--timer-left) rounded-full',
              tone.bar
            )}
            style={
              {
                '--timer-left': `${classTimerLeftPercent(left, timer.durationMs)}%`,
              } as CSSProperties
            }
          />
        </span>
      )}
    </div>
  );
}
