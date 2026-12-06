// Type-only: a value import of './messages' here closes an import cycle
// through room-commands and leaves its schemas uninitialized.
import type {
  MeetRealtimeClientMessage,
  MeetRealtimeServerMessage,
} from './messages';
import { canMeetRealtimeLeadActivities } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetPresenceMessage,
} from './room';
import { targetsHostFromCoHost } from './room-admins';
import { denied, outcome } from './room-outcome';

/**
 * Every accepted request writes the pacing state and fans out to its targets,
 * so one sender costs the room at most one write and one fan-out a second,
 * the same bound reactions have. Clients send the leader's last surface after
 * the interval, so a dropped update is never the final one.
 */
export const MEET_NAVIGATION_UPDATE_INTERVAL_MS = 1000;
export const MEET_NAVIGATION_REQUEST_INTERVAL_MS = 1000;

/**
 * Follow & Summon relay a host's or co-host's current view to chosen people
 * in the room. The room's `navigationAutoAccept` policy decides whether people
 * move at once or are asked first (`ask`). Any participant can send a
 * targetless stop to clear their own follow state.
 */
export function applyRoomNavigation(
  state: MeetRoomSnapshot,
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  now: string
): MeetRoomOutcome | null {
  if (message.type !== 'navigation.request') return null;
  const sender = token.userId;
  const presence = state.presence[sender];
  if (!presence) return denied(state, 'awaiting_admission', message.requestId);

  const { targets: requestedTargets } = message;
  const stop = message.mode === 'follow.stop';
  if (stop && requestedTargets === undefined) {
    if (!presence.followingUserId) return outcome(state);
    const updated = { ...presence };
    delete updated.followingUserId;
    const next = {
      ...state,
      presence: { ...state.presence, [sender]: updated },
    };
    return outcome(next, {
      broadcast: [meetPresenceMessage(next, token.roomId)],
    });
  }
  // Summon, Follow, its updates and stops for others, and closing an activity
  // belong to the people who lead activities: the host and the room admins.
  if (!canMeetRealtimeLeadActivities(token))
    return denied(state, 'permission_denied', message.requestId);
  if (requestedTargets === undefined)
    return denied(state, 'navigation_no_targets', message.requestId);

  const time = Date.parse(now);
  // A stop is paced on its own clock, so it always lands right after a start
  // or an update. A repeat inside the interval adds nothing and is dropped.
  if (stop) {
    const lastStop = state.lastNavigationStopAt?.[sender];
    if (
      lastStop !== undefined &&
      time - lastStop < MEET_NAVIGATION_REQUEST_INTERVAL_MS
    )
      return outcome(state);
  } else {
    const update = message.mode === 'follow.update';
    const interval = update
      ? MEET_NAVIGATION_UPDATE_INTERVAL_MS
      : MEET_NAVIGATION_REQUEST_INTERVAL_MS;
    const last = state.lastNavigationAt?.[sender];
    if (last !== undefined && time - last < interval)
      return update
        ? outcome(state)
        : denied(state, 'navigation_rate_limited', message.requestId);
  }

  // 'everyone' fans out like a broadcast; explicit lists are capped by the
  // message schema (MEET_NAVIGATION_MAX_TARGETS).
  const targets =
    requestedTargets === 'everyone'
      ? Object.keys(state.presence).filter((id) => id !== sender)
      : [...new Set(requestedTargets)].filter(
          (id) => id !== sender && !!state.presence[id]
        );
  if (!targets.length)
    return denied(state, 'navigation_no_targets', message.requestId);

  // Only a start asks: updates and stops belong to a follow already accepted.
  const asks =
    (message.mode === 'summon' || message.mode === 'follow') &&
    state.settings?.navigationAutoAccept === false;
  const event: MeetRealtimeServerMessage = {
    type: 'navigation',
    mode: message.mode,
    from: sender,
    ...(message.view ? { view: message.view } : {}),
    // Only Follow mirrors an arrangement; a Summon brings one surface.
    ...(message.layout &&
    (message.mode === 'follow' || message.mode === 'follow.update')
      ? { layout: message.layout }
      : {}),
    ...(message.placement && message.mode === 'summon'
      ? { placement: message.placement }
      : {}),
    forced: true,
    ...(asks ? { ask: true } : {}),
    createdAt: now,
  };
  // Both pacing maps keep only people still in the room.
  const paced = (
    current: Record<string, number> | undefined,
    stamp: boolean
  ) => {
    const next: Record<string, number> = stamp ? { [sender]: time } : {};
    for (const [userId, at] of Object.entries(current ?? {}))
      if (!(stamp && userId === sender) && state.presence[userId])
        next[userId] = at;
    return next;
  };
  const reply =
    message.mode === 'activity.close'
      ? [
          {
            ...event,
            ...(message.requestId ? { requestId: message.requestId } : {}),
          },
        ]
      : undefined;
  // A co-host's Summon or Follow never moves the host, on any of the host's
  // devices: the host is asked, whatever the room's auto-accept policy.
  const invitesHost = message.mode === 'summon' || message.mode === 'follow';
  const eventFor = (userId: string): MeetRealtimeServerMessage =>
    invitesHost && targetsHostFromCoHost(state, token, userId)
      ? { ...event, ask: true }
      : event;
  return outcome(
    {
      ...state,
      lastNavigationAt: paced(state.lastNavigationAt, !stop),
      lastNavigationStopAt: paced(state.lastNavigationStopAt, stop),
    },
    {
      direct: targets.map((userId) => ({ userId, message: eventFor(userId) })),
      ...(reply ? { reply } : {}),
    }
  );
}
