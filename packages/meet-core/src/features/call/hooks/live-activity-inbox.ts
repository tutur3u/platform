import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import { activityOfView } from '../stage-layout/activity-ids';

/** People inside an activity closed for everyone return after this long. */
export const LIVE_CLOSE_RETURN_MS = 10_000;

/** What the inbox knows about the room's live activities. */
export type LiveInboxState = {
  enabled: boolean;
  liveIds: readonly string[];
};

/** Whether a Summon's destination is one of the room's live activities. */
export function isLiveView(live: LiveInboxState, view: MeetRoomView) {
  const id = activityOfView(view);
  return live.enabled && !!id && live.liveIds.includes(id);
}

const closeToast = (view: MeetRoomView) =>
  `meet-live-close:${activityOfView(view) ?? view.surface}`;

/**
 * Close for everyone in a room with live activities: the closer's notice
 * with Return now, and the activity closing for this person after
 * `LIVE_CLOSE_RETURN_MS`. A closed activity that goes live again in the
 * meantime stays open: `restarted` is checked before closing, and `cancel`
 * drops the wait for any view that is live again. Timers stop with the call.
 */
export function useLiveCloseCountdown() {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  const start = (
    view: MeetRoomView,
    message: string,
    returnNow: string,
    close: () => void,
    restarted: () => boolean = () => false
  ) => {
    const id = closeToast(view);
    clearTimeout(timers.current.get(id));
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      if (!restarted()) close();
    };
    timers.current.set(id, setTimeout(finish, LIVE_CLOSE_RETURN_MS));
    toast(message, {
      id,
      duration: LIVE_CLOSE_RETURN_MS,
      action: { label: returnNow, onClick: finish },
    });
  };
  const cancel = (liveIds: readonly string[]) => {
    for (const activityId of liveIds) {
      const id = `meet-live-close:${activityId}`;
      const timer = timers.current.get(id);
      if (timer === undefined) continue;
      clearTimeout(timer);
      timers.current.delete(id);
      toast.dismiss(id);
    }
  };
  return { start, cancel };
}
