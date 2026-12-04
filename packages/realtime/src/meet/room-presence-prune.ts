import type { MeetRealtimePresence } from './primitives';
import type { MeetRoomSnapshot } from './room';

export const MEET_PRESENCE_TTL_MS = 30_000;

/** Drops presence that has not been seen within the TTL and has no open socket. */
export function pruneMeetPresence(
  state: MeetRoomSnapshot,
  nowMs: number,
  connectedUserIds?: ReadonlySet<string>
): MeetRoomSnapshot {
  const presence: Record<string, MeetRealtimePresence> = {};
  let changed = false;

  for (const [userId, entry] of Object.entries(state.presence)) {
    // Open sockets are authoritative; hibernating clients need no presence writes.
    const ttl = connectedUserIds?.has(userId)
      ? Number.POSITIVE_INFINITY
      : MEET_PRESENCE_TTL_MS;
    if (Date.parse(entry.lastSeenAt) + ttl < nowMs) {
      changed = true;
      continue;
    }
    presence[userId] = entry;
  }

  return changed ? { ...state, presence } : state;
}
