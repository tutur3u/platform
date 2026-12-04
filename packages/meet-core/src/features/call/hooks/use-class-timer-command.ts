'use client';
import { useMutation } from '@tanstack/react-query';
import { commandMeetClassTimer } from '@tuturuuu/internal-api/meet-call';
import type { ClassTimerAction } from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent } from 'react';
import type { CallState } from '../lib/call-state';
import { isActivityOpen, isSpaceOwned } from '../lib/space-ownership';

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

/**
 * Space pauses or resumes the room timer for the host while no activity is
 * open, unless focus is on a control, text field or surface that uses Space
 * itself (see `isSpaceOwned`).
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
      if (isSpaceOwned(event.target) || isActivityOpen()) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
