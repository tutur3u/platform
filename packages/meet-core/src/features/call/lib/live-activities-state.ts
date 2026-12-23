import {
  type MeetLiveActivityStartGrant,
  type MeetLiveActivityStartGrants,
  type MeetLiveRoomActivity,
  type MeetRealtimePresence,
  type MeetRealtimeServerMessage,
  meetLiveActivityIdSchema,
} from '@tuturuuu/realtime/meet';
import { runsRoomActivities } from '../tools/live-activities/activity-manager';

/** The `room.settings` feature a room lists while live activities are on. */
export const LIVE_ACTIVITIES_FEATURE = 'liveActivities';

const NO_GRANT: MeetLiveActivityStartGrant = { all: false, userIds: [] };

/** The room's live activities and start grants, as it last reported them. */
export type CallRoomActivities = {
  live: MeetLiveRoomActivity[];
  grant: MeetLiveActivityStartGrants;
};

type RoomActivitiesMessage = Extract<
  MeetRealtimeServerMessage,
  { type: 'room.activities' }
>;

/** The state a `room.activities` frame replaces. */
export function reduceRoomActivities(
  message: RoomActivitiesMessage
): CallRoomActivities {
  return {
    live: Array.isArray(message.live) ? message.live : [],
    grant:
      message.grant && typeof message.grant === 'object' ? message.grant : {},
  };
}

/** What the selectors read from call state. */
export type LiveActivitiesView = {
  settingsFeatures?: readonly string[];
  roomActivities?: CallRoomActivities;
  selfUserId: string | null;
  role?: string | null;
  classRole?: string | null;
  participants: Record<string, MeetRealtimePresence>;
  settings: { personalActivities?: boolean };
};

/**
 * Whether the room lists live activities. Without it the client keeps the
 * activity flows rooms had before and sends none of the new frames.
 */
export function liveActivitiesEnabled(state: LiveActivitiesView) {
  return !!state.settingsFeatures?.includes(LIVE_ACTIVITIES_FEATURE);
}

/** The room's live activities, oldest first; empty without the feature. */
export function selectLiveActivities(state: LiveActivitiesView) {
  return liveActivitiesEnabled(state) ? (state.roomActivities?.live ?? []) : [];
}

export function isGuestPresence(
  person: Pick<MeetRealtimePresence, 'guest' | 'participantKind'> | undefined
) {
  return !!person?.guest || person?.participantKind === 'guest';
}

/** Host and co-hosts run every room activity and set start grants. */
export function canRunRoomActivities(state: LiveActivitiesView) {
  return runsRoomActivities(state);
}

/** One activity's start grant; no one when it has none. */
export function activityGrant(
  state: LiveActivitiesView,
  activityId: string
): MeetLiveActivityStartGrant {
  return state.roomActivities?.grant[activityId] ?? NO_GRANT;
}

/**
 * Whether this person may start `activityId` for the whole room, mirroring
 * the room: a host or co-host, or an admitted signed-in participant the
 * activity's grant covers. A guest is never covered.
 */
export function canStartActivityKind(
  state: LiveActivitiesView,
  activityId: string
) {
  if (!liveActivitiesEnabled(state)) return false;
  if (canRunRoomActivities(state)) return true;
  const self = state.selfUserId
    ? state.participants[state.selfUserId]
    : undefined;
  if (!self || isGuestPresence(self)) return false;
  const grant = activityGrant(state, activityId);
  return grant.all || grant.userIds.includes(self.userId);
}

/**
 * Whether this person may open an activity that is not live, just for
 * themselves. Hosts and co-hosts always may; others unless the room turned
 * `personalActivities` off. A live activity opens for anyone admitted.
 */
export function canOpenPersonalActivities(state: LiveActivitiesView) {
  return (
    !liveActivitiesEnabled(state) ||
    canRunRoomActivities(state) ||
    state.settings.personalActivities !== false
  );
}

/**
 * Whether this person may invite people to, or close for everyone, a live
 * entry: a host or co-host, or the signed-in participant who started it.
 */
export function canRunLiveEntry(
  state: LiveActivitiesView,
  entry: MeetLiveRoomActivity | undefined
) {
  if (!entry || !liveActivitiesEnabled(state)) return false;
  if (canRunRoomActivities(state)) return true;
  const self = state.selfUserId
    ? state.participants[state.selfUserId]
    : undefined;
  return !!self && !isGuestPresence(self) && entry.startedBy === self.userId;
}

/**
 * Everyone a host or co-host may grant: admitted signed-in participants who
 * do not already run activities. Guests are never grantable.
 */
export function grantableParticipants(state: LiveActivitiesView) {
  return otherPeople(state).filter((person) => !unlistedReason(person));
}

/**
 * Why a start grant never lists someone: they already run activities, they
 * are signed in but not here as a workspace member (the room treats them as a
 * guest, see `participantKind`), or they have not signed in.
 */
export type UnlistedReason = 'leads' | 'outside' | 'guest';

function unlistedReason(person: MeetRealtimePresence): UnlistedReason | null {
  if (person.guest) return 'guest';
  if (person.role === 'host' || person.roomAdmin) return 'leads';
  return isGuestPresence(person) ? 'outside' : null;
}

function otherPeople(state: LiveActivitiesView) {
  return Object.values(state.participants)
    .filter((person) => person.userId !== state.selfUserId)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Everyone else in the call a start grant does not list, and why. */
export function unlistedParticipants(state: LiveActivitiesView) {
  return otherPeople(state).flatMap((person) => {
    const reason = unlistedReason(person);
    const { userId, displayName } = person;
    return reason ? [{ userId, displayName, reason }] : [];
  });
}

/** How many admitted people have `activityId` open, and how many there are. */
export function liveHereCount(state: LiveActivitiesView, activityId: string) {
  const people = Object.values(state.participants);
  return {
    count: people.filter((person) => person.activeActivityId === activityId)
      .length,
    total: people.length,
  };
}

/** Whether `activityId` is one the room can start or list for everyone. */
export function isLiveActivityId(activityId: string) {
  return meetLiveActivityIdSchema.safeParse(activityId).success;
}

/**
 * Whether a host opening `activityId` also summons everyone to it. A room with
 * live activities invites instead (Start for everyone), so opening an activity
 * that room can list moves nobody; other activities and rooms keep the Summon.
 */
export function hostLaunchSummons(
  state: LiveActivitiesView,
  activityId: string
) {
  return !(liveActivitiesEnabled(state) && isLiveActivityId(activityId));
}

/**
 * The live entries this person may join whatever the room's tool visibility:
 * everything the room lists, except the Tuturuuu Whiteboard for anyone the
 * server holds to the guest whiteboard switch (an anonymous guest or a
 * signed-in non-member, see `whiteboardPolicy`), or whose presence is not in
 * the room yet. They reach it only through that switch.
 */
export function openableLiveIds(state: LiveActivitiesView) {
  const self = state.selfUserId
    ? state.participants[state.selfUserId]
    : undefined;
  const outside = !self || isGuestPresence(self) || !!self.external;
  return selectLiveActivities(state)
    .map((entry) => entry.id)
    .filter((id) => !(outside && id === 'board'));
}

/**
 * The activity kinds a start grant lets this person start for everyone.
 * Hosts and co-hosts already see every kind, so they have none here.
 */
export function grantedStartIds(state: LiveActivitiesView) {
  if (!liveActivitiesEnabled(state) || canRunRoomActivities(state)) return [];
  return Object.keys(state.roomActivities?.grant ?? {}).filter(
    (id) => isLiveActivityId(id) && canStartActivityKind(state, id)
  );
}
