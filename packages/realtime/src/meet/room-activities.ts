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
  MEET_LIVE_ACTIVITY_CHANGE_INTERVAL_MS,
  MEET_LIVE_ACTIVITY_INVITE_INTERVAL_MS,
  MEET_LIVE_ACTIVITY_LIMIT,
  type MeetLiveRoomActivity,
} from './room-activities-schema';
import { roomSettingsMessage } from './room-controls';
import { denied, outcome } from './room-outcome';

type GateToken = Pick<MeetRealtimeTokenPayload, 'roomId' | 'meetingId'>;
type GatedState = Pick<
  MeetRoomSnapshot,
  'roomActivities' | 'roomActivitiesEnabled' | 'roomActivityPace'
>;

/**
 * Whether this room runs live activities: the server switch is on and the
 * room id or meeting id is on the allowlist (`meetClassFeatures`).
 */
export function liveRoomActivitiesEnabled(
  features: Pick<MeetClassFeatures, 'liveActivityRooms'>,
  token: GateToken
) {
  const rooms = features.liveActivityRooms;
  return (
    !!rooms && (rooms.includes(token.roomId) || rooms.includes(token.meetingId))
  );
}

/**
 * Records the gate on the room, so every `room.settings` the room sends
 * lists the feature exactly while it is on. A room that turns it off drops
 * its live list, so turning it back on later starts empty. Unchanged rooms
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
    serverNow: now,
    ...(requestId ? { requestId } : {}),
  };
}

/**
 * What an admitted joiner receives in place of a bare `room.settings`: the
 * settings, then the live list while the room runs live activities.
 */
export function roomJoinSettings(
  state: MeetRoomSnapshot,
  now: string
): MeetRealtimeServerMessage[] {
  return [
    roomSettingsMessage(state, now),
    ...(state.roomActivitiesEnabled ? [roomActivitiesMessage(state, now)] : []),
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
    message.type === 'activity.live.invite'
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
function summon(
  sender: string,
  activityId: string,
  targets: string[],
  now: string
): MeetRoomOutcome['direct'] {
  const message: MeetRealtimeServerMessage = {
    type: 'navigation',
    mode: 'summon',
    from: sender,
    view: liveRoomActivityView(activityId),
    forced: true,
    ask: true,
    createdAt: now,
  };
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
 * Start, invite and Close for everyone. Only a host or room admin (never a
 * guest, whatever its token claims) runs them, and only in a room with live
 * activities on. Opening a live activity needs no frame: any admitted
 * participant sets their own presence `activeActivityId`, as today.
 */
export function applyLiveRoomActivity(
  state: MeetRoomSnapshot,
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: Pick<MeetClassFeatures, 'liveActivityRooms'>
): MeetRoomOutcome | null {
  if (!isLiveRoomActivityMessage(message)) return null;
  const { requestId, activityId } = message;
  if (!liveRoomActivitiesEnabled(features, token))
    return denied(state, 'live_activities_unavailable', requestId);
  const sender = token.userId;
  if (!state.presence[sender])
    return denied(state, 'awaiting_admission', requestId);
  if (!canMeetRealtimeRunActivities(token))
    return denied(state, 'permission_denied', requestId);

  const time = Date.parse(now);
  const live = state.roomActivities ?? [];
  const current = live.find((activity) => activity.id === activityId);
  const pace = state.roomActivityPace?.[sender];
  const ack = (next: MeetRoomSnapshot) =>
    requestId ? [roomActivitiesMessage(next, now, requestId)] : [];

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
