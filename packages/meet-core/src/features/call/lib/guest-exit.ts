import { forgetMeetCallGuest } from '@tuturuuu/internal-api/meet-call';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';

/** The longest leaving waits for the guest session to end. */
export const END_GUEST_SESSION_MS = 5000;

/**
 * Ends this browser's guest session in one meeting, so the next person in the
 * tab joins as a new guest. Leaving never fails for it: without an answer the
 * session stays until it expires. A late answer is dropped, because it would
 * sign out someone who has rejoined since.
 */
export async function endGuestSession(meetingId: string) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), END_GUEST_SESSION_MS);
  try {
    await forgetMeetCallGuest(meetingId, { signal: late.signal });
  } catch {
    // The session stays, as it does for someone who closes the tab.
  } finally {
    clearTimeout(timer);
  }
}

/** Whether a guest who comes back waits for the host to let them in again. */
export function guestAsksAgain(
  settings: Pick<
    MeetRoomSettings,
    'admissionClosed' | 'allowAnonymousGuests' | 'skipLobby'
  >
) {
  return (
    !settings.skipLobby ||
    !settings.allowAnonymousGuests ||
    !!settings.admissionClosed
  );
}
