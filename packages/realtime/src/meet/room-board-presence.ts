import { liveMeetBoardKey, type MeetRealtimePresence } from './primitives';

/**
 * Presence without the board keys whose claims have lapsed, so the room
 * stops naming a board once nobody renews the claim for it. Returns the
 * same map when nothing expired.
 */
export function dropExpiredBoardKeys(
  presence: Record<string, MeetRealtimePresence>,
  nowSeconds: number
) {
  let swept: Record<string, MeetRealtimePresence> | undefined;
  for (const [id, person] of Object.entries(presence)) {
    if (person.activeBoardKey === undefined) continue;
    if (liveMeetBoardKey(person, nowSeconds)) continue;
    const {
      activeBoardKey: _key,
      activeBoardExpiresAt: _expiresAt,
      ...rest
    } = person;
    swept ??= { ...presence };
    swept[id] = rest;
  }
  return swept ?? presence;
}
