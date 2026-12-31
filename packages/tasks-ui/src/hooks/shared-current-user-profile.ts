import { getCurrentUserProfile } from '@tuturuuu/internal-api/users';

type CurrentUserProfile = Awaited<ReturnType<typeof getCurrentUserProfile>>;

let inFlight: Promise<CurrentUserProfile> | null = null;

/**
 * The signed-in user's profile for display, such as presence and cursors.
 * Readers that ask while a request is running share it; nothing is kept once
 * it settles. Code that needs an answer newer than its own call, such as an
 * account check or a read after saving, uses `getCurrentUserProfile`.
 */
export function getSharedCurrentUserProfile(): Promise<CurrentUserProfile> {
  if (inFlight) return inFlight;
  const request = getCurrentUserProfile().finally(() => {
    if (inFlight === request) inFlight = null;
  });
  inFlight = request;
  return request;
}
