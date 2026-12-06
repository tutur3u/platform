import { isVerifiedTuturuuuStaffSession } from './staff-session';

type TrustSubject = Parameters<typeof isVerifiedTuturuuuStaffSession>[0];

/**
 * Accounts with a verified @tuturuuu.com email trust each other by default:
 * their calendar invitations to each other appear without an RSVP, and they
 * join each other's meetings without the lobby.
 *
 * Both sides must be current, subject-bound Auth users (never a profile, a
 * display name or a JWT projection). The domain match is exact, the address
 * must be confirmed, QA test accounts never qualify, and a linked Azure
 * identity must come from the staff tenant.
 */
export function haveTuturuuuDefaultTrust(
  a: TrustSubject,
  b: TrustSubject
): boolean {
  return isVerifiedTuturuuuStaffSession(a) && isVerifiedTuturuuuStaffSession(b);
}
