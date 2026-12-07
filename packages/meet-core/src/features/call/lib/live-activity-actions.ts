import { LIVE_ACTIVITIES_FEATURE } from './live-activities-state';
import type { MeetSignaling } from './signaling';

const unavailable = () =>
  Promise.reject(new Error('live_activities_unavailable'));

/**
 * The live-activity frames. Each is sent only to a room that lists live
 * activities, so an older room never sees a frame it would refuse; each
 * settles when the room answers with its activity list or refuses.
 */
export function createLiveActivityActions(signaling: {
  current: MeetSignaling | null;
}) {
  const connection = () => {
    const current = signaling.current;
    return current?.supports(LIVE_ACTIVITIES_FEATURE) ? current : null;
  };
  return {
    startLiveActivity: (activityId: string, boardId?: string) =>
      connection()?.request<void>({
        type: 'activity.live.start',
        activityId,
        ...(boardId && activityId === 'board' ? { boardId } : {}),
      }) ?? unavailable(),
    closeLiveActivity: (activityId: string) =>
      connection()?.request<void>({
        type: 'activity.live.close',
        activityId,
      }) ?? unavailable(),
    inviteLiveActivity: (
      activityId: string,
      targets: 'everyone' | string[] = 'everyone'
    ) =>
      connection()?.request<void>({
        type: 'activity.live.invite',
        activityId,
        targets,
      }) ?? unavailable(),
    /** Replaces one activity's grant; no one when both are empty. */
    setActivityStartGrant: (
      activityId: string,
      grant: { all: boolean; userIds: string[] }
    ) =>
      connection()?.request<void>({
        type: 'activity.live.grant',
        activityId,
        all: grant.all,
        userIds: grant.userIds,
      }) ?? unavailable(),
  };
}

export type LiveActivityActions = ReturnType<typeof createLiveActivityActions>;
