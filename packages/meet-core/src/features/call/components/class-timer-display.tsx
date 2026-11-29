'use client';

import { formatClassTimer } from '@tuturuuu/realtime/meet';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  type ClassTimer,
  type ClassTimerUrgency,
  classTimerLeftPercent,
  classTimerUrgency,
  useClassTimerRemaining,
} from './class-timer-clock';

/** Text and bar tones per urgency, from the design system's tokens. */
export const CLASS_TIMER_TONE: Record<
  ClassTimerUrgency,
  { text: string; bar: string }
> = {
  calm: { text: 'text-foreground', bar: 'bg-primary' },
  warning: { text: 'text-dynamic-orange', bar: 'bg-dynamic-orange' },
  critical: { text: 'text-dynamic-red', bar: 'bg-dynamic-red' },
  paused: { text: 'text-muted-foreground', bar: 'bg-muted-foreground' },
  ended: { text: 'text-dynamic-red', bar: 'bg-dynamic-red' },
};

const PROGRESS_TONE = {
  calm: 'default',
  warning: 'warning',
  critical: 'critical',
  paused: 'muted',
  ended: 'critical',
} as const;

/**
 * The room timer as hosts and co-hosts see it on the Timer page: the time
 * left at a glance from across the room, with a bar of what remains. It is
 * not a live region; the header's status announces changes.
 */
export function ClassTimerDisplay({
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
  const label = ended
    ? t('class_timer_ended')
    : t('class_timer_remaining', { time: formatClassTimer(left) });
  return (
    <div
      className="grid justify-items-center gap-3 rounded-2xl border bg-card px-4 py-6 @min-[480px]:py-10"
      data-slot="class-timer-display"
      data-urgency={urgency}
      title={`${t('class_timer')} · ${label}`}
    >
      <p className="font-medium text-muted-foreground text-sm">
        {urgency === 'paused' ? t('class_timer_paused') : t('class_timer')}
      </p>
      <p
        className={cn(
          'font-mono font-semibold text-6xl tabular-nums leading-none tracking-tight @min-[480px]:text-8xl',
          tone.text,
          urgency === 'critical' && 'motion-safe:animate-pulse'
        )}
      >
        <span className="sr-only">{t('class_timer')}: </span>
        {ended ? t('class_timer_ended') : formatClassTimer(left)}
      </p>
      <Progress
        aria-label={label}
        className="max-w-md"
        indicatorTone={PROGRESS_TONE[urgency]}
        track="muted"
        value={classTimerLeftPercent(left, timer.durationMs)}
      />
    </div>
  );
}
