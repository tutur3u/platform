'use client';
import { useMutation } from '@tanstack/react-query';
import { commandMeetClassTimer } from '@tuturuuu/internal-api/meet-call';
import type { ClassTimerAction } from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent } from 'react';
import type { CallState } from '../lib/call-state';

export type ClassTimerCommandInput = {
  action: ClassTimerAction;
  durationMs?: number;
  deltaMs?: number;
  sounds?: boolean;
};

/**
 * Sends one room timer command. The room applies it and every client
 * follows the room's new timer, so nothing changes here until it does.
 */
export function useClassTimerCommand(meetingId: string) {
  const t = useTranslations('meet.call');
  return useMutation({
    mutationFn: (input: ClassTimerCommandInput) =>
      commandMeetClassTimer(meetingId, input),
    onError: () =>
      toast.error(t('class_timer_command_failed'), {
        id: 'meet-class-timer-failed',
      }),
  });
}

/** Text fields and controls keep Space for themselves. */
const OWNS_SPACE =
  'input, textarea, select, button, a[href], [role="button"], [role="switch"], [role="slider"], [role="menuitem"], [contenteditable=""], [contenteditable="true"]';

/**
 * Space pauses or resumes the room timer for the host, unless focus is on a
 * control or text field that uses Space itself.
 */
export function useClassTimerSpaceShortcut(
  timer: CallState['classTimer'],
  send: (action: 'pause' | 'resume') => void,
  enabled: boolean
) {
  const status = timer?.status;
  const toggle = useEffectEvent(() => {
    if (status === 'running') send('pause');
    else if (status === 'paused') send('resume');
  });
  const active = enabled && (status === 'running' || status === 'paused');
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space' ||
        event.repeat ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const target = event.target as Element | null;
      if (target?.closest?.(OWNS_SPACE)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
