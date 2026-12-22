'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { leaveCall } from '../components/leave-call';
import type { CallState } from '../lib/call-state';
import { endGuestSession, guestAsksAgain } from '../lib/guest-exit';

/** A guest who pressed Leave: still leaving, or done with the leave steps. */
export type GuestExit = 'leaving' | 'over';

/**
 * Leaves the call once. The room leaves for the person when the meeting ends
 * or the host removes them; only a guest who pressed Leave also ends their
 * session, after the leave steps that still need it.
 */
export function useCallLeave({
  state,
  canManage,
  guestMeetingId,
  steps,
  onStart,
  onGuestExit,
  t,
}: {
  state: Pick<CallState, 'admission' | 'ended' | 'settings'>;
  canManage: boolean;
  /** The meeting a guest is in; unset for someone with an account. */
  guestMeetingId: string | undefined;
  steps: () => Omit<Parameters<typeof leaveCall>[0], 'guestMeetingId'>;
  onStart: () => void;
  onGuestExit: (exit: GuestExit) => void;
  t: Parameters<typeof leaveCall>[1];
}) {
  const leftRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const leave = useCallback(
    (pressed: boolean) => {
      if (leftRef.current) return;
      leftRef.current = true;
      const sessionToEnd = pressed ? guestMeetingId : undefined;
      onStart();
      setSaving(true);
      if (sessionToEnd) onGuestExit('leaving');
      void leaveCall({ ...steps(), guestMeetingId }, t)
        .then(() => {
          if (!sessionToEnd) return;
          onGuestExit('over');
          return endGuestSession(sessionToEnd);
        })
        .finally(() => setSaving(false));
    },
    [guestMeetingId, steps, onStart, onGuestExit, t]
  );
  useEffect(() => {
    if (state.ended || state.admission === 'denied') leave(false);
  }, [state.ended, state.admission, leave]);
  const leaveNow = useCallback(() => leave(true), [leave]);
  /** Leaves before joining, or cancels a request to join. */
  const leaveLobby = () => {
    steps().disconnect();
    if (guestMeetingId) void endGuestSession(guestMeetingId);
  };
  return {
    leftRef,
    saving,
    /** The host has a choice to make; a guest may have to ask again. */
    confirmsLeave:
      canManage || (!!guestMeetingId && guestAsksAgain(state.settings)),
    leaveNow,
    leaveLobby,
  };
}
