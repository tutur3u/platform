'use client';

import { Clock3, Maximize2, Minimize2, Pause, Play } from '@tuturuuu/icons';
import { formatClassTimer } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { CSSProperties, ReactNode } from 'react';
import {
  type ClassTimer,
  type ClassTimerUrgency,
  classTimerLeftPercent,
  classTimerUrgency,
  useClassTimerRemaining,
} from '../components/class-timer-clock';
import { CLASS_TIMER_TONE } from '../components/class-timer-display';
import { ClassTimerSoundMuteButton } from '../components/class-timer-sound-controls';
import { useClassTimerCompact } from '../hooks/use-class-timer-sound-mute';
import {
  useClassTimerCommand,
  useClassTimerSpaceShortcut,
} from '../hooks/use-class-timer-command';

const FRAME: Record<ClassTimerUrgency, string> = {
  calm: 'border-border',
  warning: 'border-dynamic-orange/60 ring-2 ring-dynamic-orange/20',
  critical: 'border-dynamic-red/70 ring-2 ring-dynamic-red/30',
  paused: 'border-border border-dashed',
  ended: 'border-dynamic-red ring-4 ring-dynamic-red/25',
};

function PillButton({
  label,
  onClick,
  pressed,
  disabled,
  keyShortcuts,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  keyShortcuts?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={label}
          aria-pressed={pressed}
          aria-keyshortcuts={keyShortcuts}
          disabled={disabled}
          className="size-8 shrink-0 pointer-coarse:size-11"
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The host's pause or resume on the floating timer; Space does the same. */
function HostToggle({
  meetingId,
  timer,
}: {
  meetingId: string;
  timer: ClassTimer;
}) {
  const t = useTranslations('meet.call');
  const command = useClassTimerCommand(meetingId);
  const send = (action: 'pause' | 'resume') => command.mutate({ action });
  useClassTimerSpaceShortcut(timer, send, !command.isPending);
  const paused = timer.status === 'paused';
  return (
    <PillButton
      label={t(paused ? 'class_timer_resume' : 'class_timer_pause')}
      keyShortcuts="Space"
      disabled={command.isPending}
      onClick={() => send(paused ? 'resume' : 'pause')}
    >
      {paused ? (
        <Play aria-hidden="true" className="size-4" />
      ) : (
        <Pause aria-hidden="true" className="size-4" />
      )}
    </PillButton>
  );
}

/**
 * The room timer, floating over the stage for everyone: over the call and
 * any open activity. It turns to a warning in the last minute, to critical
 * in the last ten seconds, and rings briefly when time is up. Each client
 * counts down from the room's end time, so it never needs a tick from the
 * room. Viewers can shrink it and mute its sounds; the host can pause and
 * resume it here. It is not a live region; the header's status announces
 * changes once.
 */
export function StageTimerPill({
  timer,
  clockSkew = 0,
  hostMeetingId,
}: {
  timer: ClassTimer;
  clockSkew?: number;
  /** Present for the host, who may pause and resume from the pill. */
  hostMeetingId?: string;
}) {
  const t = useTranslations('meet.call');
  const { compact, setCompact } = useClassTimerCompact();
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
  const sizeLabel = t(compact ? 'class_timer_expand' : 'class_timer_compact');
  return (
    <div
      className={cn(
        'relative inline-flex max-w-[calc(100vw-2rem)] items-center overflow-hidden rounded-full border bg-background/90 shadow-lg backdrop-blur',
        compact
          ? 'h-10 gap-1 pr-1 pl-3'
          : 'h-12 gap-2 pr-1.5 pl-4 sm:h-14 sm:pr-2',
        FRAME[urgency],
        tone.text,
        urgency === 'critical' && 'motion-safe:animate-pulse'
      )}
      data-slot="stage-timer"
      data-compact={compact || undefined}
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
      <Icon
        aria-hidden="true"
        className={cn('shrink-0', compact ? 'size-4' : 'size-5 sm:size-6')}
      />
      <span className="sr-only">{t('class_timer')}: </span>
      <span
        className={cn(
          'font-mono font-semibold tabular-nums leading-none',
          compact ? 'text-lg' : 'text-2xl sm:text-3xl'
        )}
      >
        {ended ? t('class_timer_ended') : formatClassTimer(left)}
      </span>
      {urgency === 'paused' && !compact && (
        <span className="font-medium text-sm">{t('class_timer_paused')}</span>
      )}
      {!ended && (
        <span
          className="ml-1 flex items-center"
          data-slot="stage-timer-actions"
        >
          {hostMeetingId && (
            <HostToggle meetingId={hostMeetingId} timer={timer} />
          )}
          <ClassTimerSoundMuteButton timer={timer} />
          <PillButton
            label={sizeLabel}
            pressed={compact}
            onClick={() => setCompact(!compact)}
          >
            {compact ? (
              <Maximize2 aria-hidden="true" className="size-4" />
            ) : (
              <Minimize2 aria-hidden="true" className="size-4" />
            )}
          </PillButton>
        </span>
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
