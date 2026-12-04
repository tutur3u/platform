'use client';

import {
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Timer as TimerIcon,
} from '@tuturuuu/icons';
import {
  CLASS_TIMER_ADJUST_MS,
  CLASS_TIMER_MAX_MS,
  CLASS_TIMER_PRESETS_MS,
  type ClassTimerAction,
  classTimerSoundsOn,
  formatClassTimer,
} from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { useClassTimerCommand } from '../hooks/use-class-timer-command';
import type { CallState } from '../lib/call-state';
import { isExternalRoomAdmin } from '../lib/participant-identity';
import { useClassTimerRemaining } from './class-timer-clock';
import { ClassTimerConfirm } from './class-timer-confirm';
import { ClassTimerDisplay } from './class-timer-display';
import { ClassTimerSoundSetting } from './class-timer-sound-controls';

type TimerAction = ClassTimerAction;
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
 * Timer controls for hosts and co-hosts: presets, a custom length and the
 * Timer sounds switch, and for the host minus and plus a minute, pause,
 * resume, reset and stop. Rendered on the Activities Timer page. Every
 * change goes through the room, so all clients follow one shared timer.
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
  const [startSounds, setStartSounds] = useState(true);
  const timer = state.classTimer;
  const canStart = canStartClassTimer(state);
  const canControl = state.classTimerEnabled && state.classRole === 'host';
  const command = useClassTimerCommand(meetingId);
  const { remaining, ended } = useRemaining(timer, state.classTimerClockSkew);
  const live = timer && !ended ? timer : null;
  const send = (action: TimerAction, durationMs?: number) =>
    command.mutate({
      action,
      durationMs,
      ...(action === 'start' ? { sounds: startSounds } : {}),
    });
  const adjust = (deltaMs: number) =>
    command.mutate({ action: 'adjust', deltaMs });
  const customMinutes = Number(custom);
  const customValid =
    Number.isInteger(customMinutes) &&
    customMinutes >= 1 &&
    customMinutes <= 180;
  const left = remaining ?? 0;
  return (
    <div className="grid gap-4">
      {timer && (
        <ClassTimerDisplay
          timer={timer}
          clockSkew={state.classTimerClockSkew}
        />
      )}
      {canControl && live && (
        <div
          className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:justify-center"
          data-slot="class-timer-host-actions"
        >
          <Button
            aria-label={t('class_timer_remove_minute')}
            disabled={command.isPending || left <= CLASS_TIMER_ADJUST_MS}
            onClick={() => adjust(-CLASS_TIMER_ADJUST_MS)}
            size="sm"
            type="button"
            variant="outline"
          >
            <Minus aria-hidden="true" className="size-4" />
            {t('class_timer_minute_step')}
          </Button>
          {live.status === 'running' ? (
            <Button
              aria-keyshortcuts="Space"
              disabled={command.isPending}
              onClick={() => send('pause')}
              size="sm"
              type="button"
            >
              <Pause aria-hidden="true" className="size-4" />
              {t('class_timer_pause')}
            </Button>
          ) : (
            <Button
              aria-keyshortcuts="Space"
              disabled={command.isPending}
              onClick={() => send('resume')}
              size="sm"
              type="button"
            >
              <Play aria-hidden="true" className="size-4" />
              {t('class_timer_resume')}
            </Button>
          )}
          <Button
            aria-label={t('class_timer_add_minute')}
            disabled={
              command.isPending ||
              left + CLASS_TIMER_ADJUST_MS > CLASS_TIMER_MAX_MS
            }
            onClick={() => adjust(CLASS_TIMER_ADJUST_MS)}
            size="sm"
            type="button"
            variant="outline"
          >
            <Plus aria-hidden="true" className="size-4" />
            {t('class_timer_minute_step')}
          </Button>
          <ClassTimerConfirm
            title={t('class_timer_reset_confirm_title')}
            description={t('class_timer_reset_confirm_body', {
              minutes: Math.max(1, Math.round(live.durationMs / 60_000)),
            })}
            action={t('class_timer_reset')}
            onConfirm={() =>
              command.mutate({
                action: 'start',
                durationMs: live.durationMs,
                sounds: classTimerSoundsOn(live),
              })
            }
          >
            <Button
              disabled={command.isPending}
              size="sm"
              type="button"
              variant="outline"
              className="col-span-1 sm:col-auto"
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              {t('class_timer_reset')}
            </Button>
          </ClassTimerConfirm>
          <ClassTimerConfirm
            title={t('class_timer_stop_confirm_title')}
            description={t('class_timer_stop_confirm_body')}
            action={t('class_timer_stop')}
            onConfirm={() => send('stop')}
          >
            <Button
              disabled={command.isPending}
              size="sm"
              type="button"
              variant="outline"
              className="col-span-2 sm:col-auto"
            >
              <Square aria-hidden="true" className="size-4" />
              {t('class_timer_stop')}
            </Button>
          </ClassTimerConfirm>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CLASS_TIMER_PRESETS_MS.map((durationMs) => (
          <Button
            key={durationMs}
            aria-pressed={customMinutes * 60_000 === durationMs}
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
          className="max-sm:w-full"
          disabled={!canStart || !customValid || command.isPending}
          onClick={() => send('start', customMinutes * 60_000)}
          size="sm"
          type="button"
        >
          <Play aria-hidden="true" className="size-4" />
          {t('class_timer_start')}
        </Button>
      </div>
      <ClassTimerSoundSetting
        checked={live ? classTimerSoundsOn(live) : startSounds}
        disabled={live ? !canControl : !canStart}
        onCheckedChange={(sounds) => {
          setStartSounds(sounds);
          if (live) command.mutate({ action: 'sounds', sounds });
        }}
      />
    </div>
  );
}
