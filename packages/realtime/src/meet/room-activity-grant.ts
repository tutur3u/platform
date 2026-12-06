import { canMeetRealtimeRunActivities } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import {
  MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT,
  MEET_LIVE_ACTIVITY_NO_GRANT,
  type MeetLiveActivityStartGrant,
  type MeetLiveActivityStartGrants,
  type MeetLiveRoomActivity,
} from './room-activities-schema';

type Actor = Pick<
  MeetRealtimeTokenPayload,
  'userId' | 'role' | 'scopes' | 'guest' | 'participantKind'
>;

/**
 * The call's start grants by activity id. A room without them, including
 * every new call, grants no one.
 */
export function activityStartGrants(
  state: Pick<MeetRoomSnapshot, 'activityStartGrant'>
): MeetLiveActivityStartGrants {
  return state.activityStartGrant ?? {};
}

/** One activity's start grant; no one when it has none. */
export function activityStartGrant(
  state: Pick<MeetRoomSnapshot, 'activityStartGrant'>,
  activityId: string
): MeetLiveActivityStartGrant {
  return activityStartGrants(state)[activityId] ?? MEET_LIVE_ACTIVITY_NO_GRANT;
}

/**
 * The grants after an `activity.live.grant` frame replaces one activity's
 * grant, deduplicated. A grant to no one drops the activity's entry. Null
 * when a new entry would pass the per-call limit.
 */
export function replacedStartGrants(
  state: Pick<MeetRoomSnapshot, 'activityStartGrant'>,
  message: { activityId: string; all?: boolean; userIds?: string[] }
): MeetLiveActivityStartGrants | null {
  const grants = { ...activityStartGrants(state) };
  const grant: MeetLiveActivityStartGrant = {
    all: message.all === true,
    userIds: [...new Set(message.userIds ?? [])],
  };
  if (!grant.all && !grant.userIds.length) {
    delete grants[message.activityId];
    return grants;
  }
  if (
    !(message.activityId in grants) &&
    Object.keys(grants).length >= MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT
  )
    return null;
  grants[message.activityId] = grant;
  return grants;
}

function isGuest(actor: Pick<Actor, 'guest' | 'participantKind'>) {
  return !!actor.guest || actor.participantKind === 'guest';
}

/**
 * Who may start this activity, read again on every frame: a host or
 * co-host, or an admitted signed-in participant its grant covers. A guest is
 * never covered, whatever the grant or its token says.
 */
export function canStartLiveActivity(
  state: MeetRoomSnapshot,
  actor: Actor,
  activityId: string
) {
  if (canMeetRealtimeRunActivities(actor)) return true;
  if (isGuest(actor) || !state.presence[actor.userId]) return false;
  const grant = activityStartGrant(state, activityId);
  return grant.all || grant.userIds.includes(actor.userId);
}

/**
 * Who may invite people to, or Close for everyone, a live entry: a host or
 * co-host, or the signed-in participant who started that entry. Inviting
 * also needs `canStartLiveActivity`, so a revoked starter only closes.
 */
export function canRunLiveActivity(
  actor: Actor,
  entry: MeetLiveRoomActivity | undefined
) {
  if (canMeetRealtimeRunActivities(actor)) return true;
  return !!entry && !isGuest(actor) && entry.startedBy === actor.userId;
}
