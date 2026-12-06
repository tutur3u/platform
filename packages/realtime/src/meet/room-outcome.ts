import type { MeetRoomOutcome, MeetRoomSnapshot } from './room';
export function outcome(
  state: MeetRoomSnapshot,
  partial: Partial<Omit<MeetRoomOutcome, 'state'>> = {}
): MeetRoomOutcome {
  return {
    broadcast: [],
    direct: [],
    disconnect: [],
    reply: [],
    sfu: null,
    toManagers: [],
    ...partial,
    state,
  };
}
export function denied(
  state: MeetRoomSnapshot,
  error: string,
  requestId?: string
) {
  return outcome(state, { reply: [{ error, requestId, type: 'error' }] });
}

/**
 * Room-shared activity and pen-board state with their rate buckets, and the
 * last released assessment analysis report. A room that ends drops all of
 * it, whether someone ended it or its time ran out, so no answer, key,
 * report or drawing outlives the room.
 */
export const ENDED_ROOM_TOOLS = {
  roomAdmins: undefined,
  roomActivities: undefined,
  roomActivityPace: undefined,
  activityStartGrant: undefined,
  liveActivities: undefined,
  liveActivityLimits: undefined,
  penboard: undefined,
  penboardLimits: undefined,
  upskiiPresentation: undefined,
  upskiiLive: undefined,
  upskiiPresentationLimits: undefined,
  upskiiNativeMutationBudget: undefined,
  assessmentAnalysis: undefined,
  assessmentAnalysisRelease: undefined,
} satisfies Partial<MeetRoomSnapshot>;
