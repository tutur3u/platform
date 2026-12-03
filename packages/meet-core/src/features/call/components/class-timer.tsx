'use client';

import { useMutation } from '@tanstack/react-query';
import { Timer as TimerIcon } from '@tuturuuu/icons';
import { commandMeetClassTimer } from '@tuturuuu/internal-api/meet-call';
import {
  CLASS_TIMER_PRESETS_MS,
  formatClassTimer,
} from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { CallState } from '../lib/call-state';
import { isExternalRoomAdmin } from '../lib/participant-identity';
import { useClassTimerRemaining } from './class-timer-clock';
import { ClassTimerDisplay } from './class-timer-display';

type TimerAction = 'start' | 'pause' | 'resume' | 'stop';
type Timer = CallState['classTimer'];
const useRemaining = useClassTimerRemaining;

/** Whether this person may start the room timer. */
export function canStartClassTimer(state: CallState) {
  return (
    state.classTimerEnabled &&
    !isExternalRoomAdmin(state) &&
    (state.classRole === 'host' || state.classRole === 'cohost')
  );
}

type TimerPhase = 'none' | 'running' | 'paused' | 'ended';

/**
 * Text for the room's one polite timer status: empty at first, then the
 * latest change (started, paused, Time's up, stopped). The ticking time is
 * never announced, and a timer already running on join is not re-announced.
 */
export function useClassTimerAnnouncement(timer: Timer, clockSkew = 0) {
  const t = useTranslations('meet.call');
  const { ended } = useRemaining(timer, clockSkew);
  const phase: TimerPhase = !timer
    ? 'none'
    : ended
      ? 'ended'
      : timer.status === 'paused'
        ? 'paused'
        : 'running';
  const [seen, setSeen] = useState(phase);
  const [text, setText] = useState('');
  if (phase !== seen) {
    setSeen(phase);
    setText(
      t(
        phase === 'none'
          ? 'class_timer_stopped'
          : phase === 'ended'
            ? 'class_timer_ended'
            : phase === 'paused'
              ? 'class_timer_paused'
              : 'class_timer_started'
      )
    );
  }
  return text;
}

/**
 * The read-only timer chip everyone sees while the room timer runs or is
 * paused. Hosts set and change it from Activities. Once time is up it steps
 * aside: the stage's one Time's up notice says so, with its own close button.
 * It is not a live region; the header's status announces changes (see
 * `useClassTimerAnnouncement`).
 */
export function ClassTimerChip({
  timer,
  clockSkew = 0,
  className,
}: {
  timer: NonNullable<Timer>;
  /** `CallState.classTimerClockSkew`, measured when the timer arrived. */
  clockSkew?: number;
  className?: string;
}) {
  const t = useTranslations('meet.call');
  const { remaining, ended } = useRemaining(timer, clockSkew);
  if (ended) return null;
  const time = formatClassTimer(remaining ?? 0);
  return (
    <span
      className={cn(
        'inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-2.5 font-medium text-sm tabular-nums',
        className
      )}
      data-slot="class-timer-chip"
      title={`${t('class_timer')} · ${t('class_timer_remaining', { time })}`}
    >
      <TimerIcon className="size-4 shrink-0" aria-hidden="true" />
      <span className="sr-only">{t('class_timer')}: </span>
      <span className="truncate">{time}</span>
    </span>
  );
}

/**
 * Timer controls for hosts and co-hosts: presets, a custom length, and for
 * the host pause, resume and stop. Rendered on the Activities Timer page.
 */
export function ClassTimerControls({
  meetingId,
  state,
}: {
  meetingId: string;
  state: CallState;
}) {
  const t = useTranslations('meet.call');
  const minutesId = useId();
  const [custom, setCustom] = useState('15');
  const timer = state.classTimer;
  const canStart = canStartClassTimer(state);
  const canControl = state.classTimerEnabled && state.classRole === 'host';
  const command = useMutation({
    mutationFn: (input: { action: TimerAction; durationMs?: number }) =>
      commandMeetClassTimer(meetingId, input),
  });
  const send = (action: TimerAction, durationMs?: number) =>
    command.mutate({ action, durationMs });
  const customMinutes = Number(custom);
  const customValid =
    Number.isInteger(customMinutes) &&
    customMinutes >= 1 &&
    customMinutes <= 180;
  return (
    <div className="grid gap-4">
      {timer && (
        <ClassTimerDisplay
          timer={timer}
          clockSkew={state.classTimerClockSkew}
        />
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CLASS_TIMER_PRESETS_MS.map((durationMs) => (
          <Button
            key={durationMs}
            disabled={!canStart}
            onClick={() => setCustom(String(durationMs / 60_000))}
            size="sm"
            type="button"
            variant="outline"
          >
            {t('class_timer_preset', { minutes: durationMs / 60_000 })}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-1.5">
          <label className="font-medium text-sm" htmlFor={minutesId}>
            {t('class_timer_minutes')}
          </label>
          <Input
            id={minutesId}
            inputMode="numeric"
            max={180}
            min={1}
            onChange={(event) => setCustom(event.target.value)}
            placeholder={t('class_timer_preset', { minutes: 15 })}
            type="number"
            value={custom}
          />
        </div>
        <Button
          disabled={!canStart || !customValid || command.isPending}
          onClick={() => send('start', customMinutes * 60_000)}
          size="sm"
          type="button"
        >
          {t('class_timer_start')}
        </Button>
      </div>
      {canControl && timer && (
        <div className="flex flex-wrap gap-2">
          {timer.status === 'running' && (
            <Button
              onClick={() => send('pause')}
              size="sm"
              type="button"
              variant="outline"
            >
              {t('class_timer_pause')}
            </Button>
          )}
          {timer.status === 'paused' && (
            <Button
              onClick={() => send('resume')}
              size="sm"
              type="button"
              variant="outline"
            >
              {t('class_timer_resume')}
            </Button>
          )}
          <Button
            onClick={() => send('stop')}
            size="sm"
            type="button"
            variant="outline"
          >
            {t('class_timer_stop')}
          </Button>
        </div>
      )}
    </div>
  );
}
