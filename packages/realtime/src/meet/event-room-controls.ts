import { MEET_EVENT_GUEST_LIMIT } from './event-admission';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';

const adminSettings = new Set([
  'allowAnonymousGuests',
  'skipLobby',
  'maxParticipants',
  'eventMode',
]);

export function changesEventRoomPolicy(
  token: MeetRealtimeTokenPayload,
  settings: object
) {
  return Boolean(
    token.eventRoom &&
    Object.keys(settings).some((key) => adminSettings.has(key))
  );
}

export function eventRoomAllowsOperation(
  token: MeetRealtimeTokenPayload,
  action: string
) {
  const policy = token.eventRoom;
  if (!policy) return true;
  if (action.startsWith('recording.')) return policy.recording;
  if (action.startsWith('self.') || action.startsWith('transcri'))
    return policy.transcription;
  if (action.startsWith('mira.') || action.startsWith('live.'))
    return policy.mira;
  return true;
}

function eventRoomIsFull(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload
) {
  if (
    !state.eventRoom ||
    state.waiting[token.userId] ||
    state.presence[token.userId]
  )
    return false;
  const people = Object.values(state.presence);
  const reserved =
    token.role !== 'host' && !people.some((person) => person.role === 'host')
      ? 1
      : 0;
  return (
    people.length + Object.keys(state.waiting).length + reserved >=
    (token.limits.maxParticipants ?? 0)
  );
}

export function roomJoinCapacityReached(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  event: number | undefined
) {
  if (eventRoomIsFull(state, token)) return true;
  if (!event || !token.guest) return false;
  const guests = [
    ...Object.values(state.presence),
    ...Object.values(state.waiting),
  ].filter((person) => person.guest);
  const accountId = token.accountId ?? token.userId;
  if (
    guests.some(
      (person) =>
        person.userId !== token.userId &&
        (person.accountId ?? person.userId) === accountId
    )
  )
    return true;
  return (
    !state.presence[token.userId] &&
    !state.waiting[token.userId] &&
    guests.length >= MEET_EVENT_GUEST_LIMIT
  );
}
