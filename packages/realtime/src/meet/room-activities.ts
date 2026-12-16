import type { MeetClassFeatures } from './class-features';
// Type-only: a value import of './messages' here closes an import cycle
// through room-commands and leaves its schemas uninitialized.
import type {
  MeetRealtimeClientMessage,
  MeetRealtimeServerMessage,
  MeetRoomView,
} from './messages';
import { canMeetRealtimeRunActivities } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomOutcome, MeetRoomSnapshot } from './room';
import {
  type LiveRoomActivitiesServerMessage,
  type LiveRoomActivityClientMessage,
  MEET_LIVE_ACTIVITIES_ALL_ROOMS,
  MEET_LIVE_ACTIVITY_CHANGE_INTERVAL_MS,
  MEET_LIVE_ACTIVITY_INVITE_INTERVAL_MS,
  MEET_LIVE_ACTIVITY_LIMIT,
  type MeetLiveRoomActivity,
} from './room-activities-schema';
import {
  activityStartGrants,
  canRunLiveActivity,
  canStartLiveActivity,
  replacedStartGrants,
} from './room-activity-grant';
import { roomSettingsMessage } from './room-controls';
import { denied, outcome } from './room-outcome';

type GateToken = Pick<MeetRealtimeTokenPayload, 'roomId' | 'meetingId'>;
type GatedState = Pick<
  MeetRoomSnapshot,
  | 'roomActivities'
  | 'roomActivitiesEnabled'
  | 'roomActivityPace'
  | 'activityStartGrant'
>;

/**
 * Whether this room runs live activities: the server switch is on and the
 * allowlist is `*` or lists the room id or meeting id (`meetClassFeatures`).
 */
export function liveRoomActivitiesEnabled(
  features: Pick<MeetClassFeatures, 'liveActivityRooms'>,
  token: GateToken
) {
  const rooms = features.liveActivityRooms;
  return (
    !!rooms &&
    (rooms.includes(MEET_LIVE_ACTIVITIES_ALL_ROOMS) ||
      rooms.includes(token.roomId) ||
      rooms.includes(token.meetingId))
  );
}

/**
 * Records the gate on the room, so every `room.settings` the room sends
 * lists the feature exactly while it is on. A room that turns it off drops
 * its live list and grant, so turning it back on later starts empty and
 * grants no one. Unchanged rooms
 * keep their state object.
 */
export function gateRoomActivities<State extends GatedState>(
  state: State,
  token: GateToken,
  features: Pick<MeetClassFeatures, 'liveActivityRooms'>
): State {
  const enabled = liveRoomActivitiesEnabled(features, token);
  if (enabled === !!state.roomActivitiesEnabled) return state;
  if (enabled) return { ...state, roomActivitiesEnabled: true };
  return {
    ...state,
    roomActivitiesEnabled: undefined,
    roomActivities: undefined,
    roomActivityPace: undefined,
    activityStartGrant: undefined,
  };
}

export function roomActivitiesMessage(
  state: GatedState,
  now: string,
  requestId?: string
): LiveRoomActivitiesServerMessage {
  return {
    type: 'room.activities',
    live: state.roomActivities ?? [],
    grant: activityStartGrants(state),
    serverNow: now,
    ...(requestId ? { requestId } : {}),
  };
}

/**
 * What an admitted joiner receives in place of a bare `room.settings`: the
 * settings, then, while the room runs live activities, the live list and one
 * Summon for the newest live entry. Clients without live activities show
 * that Summon as their Join / Not now prompt; newer clients invite from the
 * list instead.
 */
export function roomJoinSettings(
  state: MeetRoomSnapshot,
  now: string
): MeetRealtimeServerMessage[] {
  const settings = roomSettingsMessage(state, now);
  if (!state.roomActivitiesEnabled) return [settings];
  const newest = state.roomActivities?.at(-1);
  return [
    settings,
    roomActivitiesMessage(state, now),
    ...(newest ? [summonMessage(newest.startedBy, newest.id, now)] : []),
  ];
}

/** `roomJoinSettings` addressed to one person admitted from the lobby. */
export function roomJoinSettingsDirect(
  state: MeetRoomSnapshot,
  userId: string,
  now: string
) {
  return roomJoinSettings(state, now).map((message) => ({ userId, message }));
}

/**
 * Whether a presence update opens an activity just for its sender while the
 * room keeps people to its live activities (`personalActivities: false`).
 * Hosts and co-hosts open anything; leaving an activity is always allowed.
 */
export function refusesPersonalActivity(
  state: Pick<
    MeetRoomSnapshot,
    'roomActivitiesEnabled' | 'roomActivities' | 'settings'
  >,
  token: MeetRealtimeTokenPayload,
  activeActivityId: string | null | undefined
) {
  return (
    !!state.roomActivitiesEnabled &&
    state.settings?.personalActivities === false &&
    !!activeActivityId &&
    !canMeetRealtimeRunActivities(token) &&
    !(state.roomActivities ?? []).some(({ id }) => id === activeActivityId)
  );
}

/** The view older clients open for a live activity. */
export function liveRoomActivityView(id: string): MeetRoomView {
  if (id.startsWith('tool:'))
    return { surface: 'tool', toolId: id.slice('tool:'.length) };
  return { surface: id as 'board' | 'document' | 'programming' };
}

function isLiveRoomActivityMessage(
  message: MeetRealtimeClientMessage
): message is LiveRoomActivityClientMessage {
  return (
    message.type === 'activity.live.start' ||
    message.type === 'activity.live.close' ||
    message.type === 'activity.live.invite' ||
    message.type === 'activity.live.grant'
  );
}

/** The sender's pacing with `patch` applied; people who left are dropped. */
function paced(
  state: MeetRoomSnapshot,
  sender: string,
  patch: { change?: number; invite?: number }
) {
  const next: NonNullable<MeetRoomSnapshot['roomActivityPace']> = {};
  for (const [userId, at] of Object.entries(state.roomActivityPace ?? {}))
    if (state.presence[userId]) next[userId] = at;
  next[sender] = { ...next[sender], ...patch };
  return next;
}

function tooSoon(last: number | undefined, time: number, interval: number) {
  return last !== undefined && time - last < interval;
}

/**
 * Today's Summon with `ask`, so clients without live activities show their
 * Join / Not now prompt. Accepting or declining changes nothing here: the
 * activity stays open to everyone until Close for everyone.
 */
function summonMessage(
  sender: string,
  activityId: string,
  now: string
): MeetRealtimeServerMessage {
  return {
    type: 'navigation',
    mode: 'summon',
    from: sender,
    view: liveRoomActivityView(activityId),
    forced: true,
    ask: true,
    createdAt: now,
  };
}

function summon(
  sender: string,
  activityId: string,
  targets: string[],
  now: string
): MeetRoomOutcome['direct'] {
  const message = summonMessage(sender, activityId, now);
  return targets.map((userId) => ({ userId, message }));
}

function inviteTargets(
  state: MeetRoomSnapshot,
  sender: string,
  requested: 'everyone' | string[]
) {
  return requested === 'everyone'
    ? Object.keys(state.presence).filter((id) => id !== sender)
    : [...new Set(requested)].filter(
        (id) => id !== sender && !!state.presence[id]
      );
}

/**
 * Start, invite, Close for everyone and the start grant, only in a room with
 * live activities on. A host or room admin (never a guest, whatever its
 * token claims) runs all of them and alone sets the grant. A participant the
 * grant covers may start and, while the grant holds, invite to what they
 * started; they may close it after a revoke.
 * Opening a live activity needs no frame: any admitted participant sets
 * their own presence `activeActivityId`, as today.
 */
export function applyLiveRoomActivity(
  state: MeetRoomSnapshot,
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: Pick<MeetClassFeatures, 'liveActivityRooms'>
): MeetRoomOutcome | null {
  if (!isLiveRoomActivityMessage(message)) return null;
  const { requestId } = message;
  if (!liveRoomActivitiesEnabled(features, token))
    return denied(state, 'live_activities_unavailable', requestId);
  const sender = token.userId;
  if (!state.presence[sender])
    return denied(state, 'awaiting_admission', requestId);

  const time = Date.parse(now);
  const pace = state.roomActivityPace?.[sender];
  const ack = (next: MeetRoomSnapshot) =>
    requestId ? [roomActivitiesMessage(next, now, requestId)] : [];

  if (message.type === 'activity.live.grant') {
    // Hosts and co-hosts only: a granted participant cannot grant others.
    if (!canMeetRealtimeRunActivities(token))
      return denied(state, 'permission_denied', requestId);
    if (tooSoon(pace?.change, time, MEET_LIVE_ACTIVITY_CHANGE_INTERVAL_MS))
      return denied(state, 'activity_live_rate_limited', requestId);
    const grants = replacedStartGrants(state, message);
    if (!grants) return denied(state, 'activity_grant_full', requestId);
    const next = {
      ...state,
      activityStartGrant: grants,
      roomActivityPace: paced(state, sender, { change: time }),
    };
    return outcome(next, {
      broadcast: [roomActivitiesMessage(next, now)],
      reply: ack(next),
    });
  }

  const { activityId } = message;
  const live = state.roomActivities ?? [];
  const current = live.find((activity) => activity.id === activityId);
  // Starting and inviting need a current grant (a host or co-host always
  // has one), so a revoked starter can no longer summon the room. Closing
  // their own entry stays theirs.
  const allowed =
    message.type === 'activity.live.close'
      ? canRunLiveActivity(token, current)
      : canStartLiveActivity(state, token, activityId) &&
        (message.type === 'activity.live.start' ||
          canRunLiveActivity(token, current));
  if (!allowed) return denied(state, 'permission_denied', requestId);

  if (message.type === 'activity.live.invite') {
    if (!current) return denied(state, 'activity_not_live', requestId);
    if (tooSoon(pace?.invite, time, MEET_LIVE_ACTIVITY_INVITE_INTERVAL_MS))
      return denied(state, 'activity_invite_rate_limited', requestId);
    const targets = inviteTargets(state, sender, message.targets ?? 'everyone');
    if (!targets.length) return denied(state, 'activity_no_targets', requestId);
    const next = {
      ...state,
      roomActivityPace: paced(state, sender, { invite: time }),
    };
    return outcome(next, {
      direct: summon(sender, activityId, targets, now),
      reply: ack(next),
    });
  }

  if (tooSoon(pace?.change, time, MEET_LIVE_ACTIVITY_CHANGE_INTERVAL_MS))
    return denied(state, 'activity_live_rate_limited', requestId);

  if (message.type === 'activity.live.start') {
    if (current) return denied(state, 'activity_live_exists', requestId);
    // Starting summons the room, so it keeps the invite pace too.
    if (tooSoon(pace?.invite, time, MEET_LIVE_ACTIVITY_INVITE_INTERVAL_MS))
      return denied(state, 'activity_invite_rate_limited', requestId);
    if (live.length >= MEET_LIVE_ACTIVITY_LIMIT)
      return denied(state, 'activity_live_full', requestId);
    const entry: MeetLiveRoomActivity = {
      id: activityId,
      startedBy: sender,
      startedAt: time,
      ...(message.boardId ? { boardId: message.boardId } : {}),
    };
    const next = {
      ...state,
      roomActivities: [...live, entry],
      roomActivityPace: paced(state, sender, { change: time, invite: time }),
    };
    return outcome(next, {
      broadcast: [roomActivitiesMessage(next, now)],
      direct: summon(
        sender,
        activityId,
        inviteTargets(state, sender, 'everyone'),
        now
      ),
      reply: ack(next),
    });
  }

  if (!current) return denied(state, 'activity_not_live', requestId);
  const next = {
    ...state,
    roomActivities: live.filter((activity) => activity !== current),
    roomActivityPace: paced(state, sender, { change: time }),
  };
  // Everyone inside goes back to the call through today's close event.
  const close: MeetRealtimeServerMessage = {
    type: 'navigation',
    mode: 'activity.close',
    from: sender,
    view: liveRoomActivityView(activityId),
    forced: true,
    createdAt: now,
  };
  const inside = Object.entries(state.presence)
    .filter(
      ([id, person]) => id !== sender && person.activeActivityId === activityId
    )
    .map(([userId]) => ({ userId, message: close }));
  return outcome(next, {
    broadcast: [roomActivitiesMessage(next, now)],
    direct: inside,
    reply: ack(next),
  });
}
