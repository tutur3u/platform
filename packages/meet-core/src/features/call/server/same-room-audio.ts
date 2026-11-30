import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';

const STAFF_AUTH_TIMEOUT_MS = 1000;

/**
 * Kill switch and durable stop fence for room-synced same-room audio groups.
 * Stays off unless the Worker var is the exact string `true` on both the
 * Meet/Parley app Worker and the Meet Realtime Worker.
 */
export function isMeetSameRoomAudioEnabled() {
  return process.env.MEET_SAME_ROOM_AUDIO_ENABLED === 'true';
}

/**
 * Staff-only opt-in trial gate on top of `MEET_SAME_ROOM_AUDIO_ENABLED`.
 * Fails closed to `true` (verified `@tuturuuu.com` staff only) unless the
 * Worker var is set to the exact string `false`.
 */
export function isMeetSameRoomAudioStaffOnly() {
  return process.env.MEET_SAME_ROOM_AUDIO_STAFF_ONLY !== 'false';
}

/**
 * Verifies a current, subject-bound `@tuturuuu.com` staff Auth record.
 * Never trusts an unverified profile or JWT email projection alone.
 */
export async function isVerifiedMeetStaffUser(
  userId: string | null | undefined,
  emailHint?: string | null
): Promise<boolean> {
  if (!userId || !isExactTuturuuuDotComEmail(emailHint)) return false;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
      controller.abort();
    }, STAFF_AUTH_TIMEOUT_MS);
  });
  try {
    const admin = await createAdminClient({
      noCookie: true,
      fetch: (input, init) =>
        fetch(input, { ...init, signal: controller.signal }),
    });
    const result = await Promise.race([
      admin.auth.admin.getUserById(userId),
      deadline,
    ]);
    return (
      result !== null &&
      !result.error &&
      result.data.user?.id === userId &&
      isVerifiedTuturuuuStaffSession(result.data.user)
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves whether an actor may access coordinated same-room audio groups.
 *
 * - Off when `MEET_SAME_ROOM_AUDIO_ENABLED` is not exact `"true"` (zero Auth lookups).
 * - While `MEET_SAME_ROOM_AUDIO_STAFF_ONLY` is not exact `"false"`, restricted to
 *   verified `@tuturuuu.com` staff sessions (guests and non-staff are always denied).
 */
export async function isMeetSameRoomAudioAllowedForActor({
  userId,
  email,
  guest = false,
  verifiedStaff,
}: {
  userId?: string | null;
  email?: string | null;
  guest?: boolean;
  /** Pre-verified staff session result from the caller's live Auth lookup. */
  verifiedStaff?: boolean;
}): Promise<boolean> {
  if (!isMeetSameRoomAudioEnabled()) return false;
  if (!isMeetSameRoomAudioStaffOnly()) return true;
  if (guest || !userId) return false;
  if (typeof verifiedStaff === 'boolean') return verifiedStaff;
  return isVerifiedMeetStaffUser(userId, email);
}
