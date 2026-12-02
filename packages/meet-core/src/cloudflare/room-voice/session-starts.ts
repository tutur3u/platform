import { DAY_MS, MAX_DAILY_STARTS, STARTS_KEY, STORAGE } from './session-types';
import type { VoiceState } from './session-types';

export type RoomVoiceStartClaim = 'accepted' | 'busy' | 'daily-limit';

/**
 * Claims one of the room's daily Mira voice starts and stores the new
 * session in the same transaction, so concurrent starts cannot both win.
 */
export function claimRoomVoiceStart(
  storage: DurableObjectStorage,
  saved: VoiceState,
  now: number
): Promise<RoomVoiceStartClaim> {
  const day = Math.floor(now / DAY_MS);
  return storage.transaction(async (txn) => {
    const starts = await txn.get<{ day: number; count: number }>(STARTS_KEY);
    const count = starts?.day === day ? starts.count : 0;
    if (await txn.get(STORAGE)) return 'busy';
    if (count >= MAX_DAILY_STARTS) return 'daily-limit';
    await txn.put(STARTS_KEY, { day, count: count + 1 });
    await txn.put(STORAGE, saved);
    await txn.setAlarm(now);
    return 'accepted';
  });
}
