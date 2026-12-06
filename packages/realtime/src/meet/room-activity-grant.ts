import { canMeetRealtimeRunActivities } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import {
  MEET_LIVE_ACTIVITY_NO_GRANT,
  type MeetLiveActivityStartGrant,
  type MeetLiveRoomActivity,
} from './room-activities-schema';

type Actor = Pick<
  MeetRealtimeTokenPayload,
  'userId' | 'role' | 'scopes' | 'guest' | 'participantKind'
>;

/**
 * The call's start grant. A room without one, including every new call,
 * grants no one.
 */
export function activityStartGrant(
  state: Pick<MeetRoomSnapshot, 'activityStartGrant'>
): MeetLiveActivityStartGrant {
  return state.activityStartGrant ?? MEET_LIVE_ACTIVITY_NO_GRANT;
}

/** The grant a `activity.live.grant` frame sets: the whole set, deduplicated. */
export function replacedStartGrant(message: {
  all?: boolean;
  userIds?: string[];
}): MeetLiveActivityStartGrant {
  return {
    all: message.all === true,
    userIds: [...new Set(message.userIds ?? [])],
  };
}

function isGuest(actor: Pick<Actor, 'guest' | 'participantKind'>) {
  return !!actor.guest || actor.participantKind === 'guest';
}

/**
 * Who may start a live activity, read again on every frame: a host or room
 * admin, or an admitted signed-in participant the grant covers. A guest is
 * never covered, whatever the grant or its token says.
 */
export function canStartLiveActivity(state: MeetRoomSnapshot, actor: Actor) {
  if (canMeetRealtimeRunActivities(actor)) return true;
  if (isGuest(actor) || !state.presence[actor.userId]) return false;
  const grant = activityStartGrant(state);
  return grant.all || grant.userIds.includes(actor.userId);
}

/**
 * Who may invite people to, or Close for everyone, a live entry: a host or
 * room admin, or the signed-in participant who started that entry.
 */
export function canRunLiveActivity(
  actor: Actor,
  entry: MeetLiveRoomActivity | undefined
) {
  if (canMeetRealtimeRunActivities(actor)) return true;
  return !!entry && !isGuest(actor) && entry.startedBy === actor.userId;
}
