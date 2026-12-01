'use client';

import { useMutation } from '@tanstack/react-query';
import { AlarmClock, Plus, X } from '@tuturuuu/icons';
import { commandMeetClassTimer } from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useState } from 'react';
import type { ClassTimer } from '../components/class-timer-clock';

/** Open layers that own Esc while they are up. */
const ESC_OWNERS =
  '[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]';

/**
 * Whether an Esc that reached the document is free for the notice: nothing
 * handled it, the page is not in full screen, no dialog or popover is open,
 * and focus rests on the page itself rather than in a control, an activity
 * or the whiteboard.
 */
export function timesUpOwnsEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return false;
  if (document.fullscreenElement) return false;
  if (document.querySelector(ESC_OWNERS)) return false;
  const active = document.activeElement;
  return (
    !active || active === document.body || active === document.documentElement
  );
}

/** How long the notice stays up when nobody is pointing at or in it. */
export const TIMES_UP_AUTO_HIDE_MS = 6_000;
const ONE_MINUTE_MS = 60_000;

export type TimesUpControls = {
  /** Hosts and co-hosts may start a fresh one-minute timer. */
  canExtend: boolean;
  /** Only the host clears the room timer. */
  canEnd: boolean;
};

/**
 * The room's one Time's up notice, at the top centre of the stage. It closes
 * from its X, from Esc while focus is in it or on the page itself, and hides
 * by itself after a few seconds, waiting while it is hovered or focused. Hosts can add a minute or end the timer from it. It
 * is not a live region: the header's status already announces Time's up.
 */
export function StageTimesUp({
  meetingId,
  timer,
  controls,
  onDismiss,
}: {
  meetingId: string;
  timer: ClassTimer;
  controls: TimesUpControls;
  onDismiss: () => void;
}) {
  const t = useTranslations('meet.call');
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  const command = useMutation({
    mutationFn: (input: { action: 'start' | 'stop'; durationMs?: number }) =>
      commandMeetClassTimer(meetingId, input),
    onSuccess: onDismiss,
    onError: () =>
      toast.error(t('class_timer_command_failed'), {
        id: 'meet-times-up-failed',
      }),
  });
  const dismiss = useEffectEvent(onDismiss);

  // The countdown restarts whenever the pointer or focus leaves.
  useEffect(() => {
    if (held) return;
    const id = setTimeout(() => dismiss(), TIMES_UP_AUTO_HIDE_MS);
    return () => clearTimeout(id);
  }, [held]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (timesUpOwnsEscape(event)) dismiss();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const minutes = Math.max(1, Math.round(timer.durationMs / ONE_MINUTE_MS));
  return (
    <div
      className="w-[min(42rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-lg"
      data-slot="stage-times-up"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        onDismiss();
      }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setFocused(false);
      }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 pr-2 pl-4">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-dynamic-red/15 text-dynamic-red"
        >
          <AlarmClock className="size-5" />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="font-bold text-lg leading-tight">
            {t('class_timer_ended')}
          </p>
          <p className="text-muted-foreground text-sm">
            {t('class_timer_ended_body', { minutes })}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9 shrink-0 rounded-full sm:order-2 pointer-coarse:size-11"
          aria-label={t('class_timer_dismiss')}
          title={t('class_timer_dismiss')}
          onClick={onDismiss}
        >
          <X aria-hidden="true" className="size-5" />
        </Button>
        {(controls.canExtend || controls.canEnd) && (
          <div
            className={cn(
              'grid w-full grid-cols-2 gap-2 sm:order-1 sm:flex sm:w-auto',
              !(controls.canExtend && controls.canEnd) && 'grid-cols-1'
            )}
          >
            {controls.canExtend && (
              <Button
                type="button"
                variant="outline"
                disabled={command.isPending}
                className="whitespace-nowrap"
                onClick={() =>
                  command.mutate({ action: 'start', durationMs: ONE_MINUTE_MS })
                }
              >
                <Plus aria-hidden="true" className="size-4" />
                {t('class_timer_add_minute')}
              </Button>
            )}
            {controls.canEnd && (
              <Button
                type="button"
                disabled={command.isPending}
                className="whitespace-nowrap"
                onClick={() => command.mutate({ action: 'stop' })}
              >
                {t('class_timer_end')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
