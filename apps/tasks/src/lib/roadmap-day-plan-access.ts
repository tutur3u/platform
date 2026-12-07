import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';

type DayPlanViewer = NonNullable<
  Parameters<typeof isVerifiedTuturuuuStaffSession>[0]
> & { banned_until?: string | null };

// Printable ASCII only, checked before lower-casing: no Unicode lookalike
// (Cyrillic, full-width, the Kelvin sign that lower-cases to "k") can turn
// into a staff address.
const PRINTABLE_ASCII = /^[\x21-\x7e]{1,254}$/u;
// The whole address: one unquoted local part and exactly tuturuuu.com, so no
// subdomain, suffix, prefix or near-miss domain matches.
const STAFF_EMAIL = /^[a-z0-9._%+-]+@tuturuuu\.com$/u;

/** The lower-cased address when it is exactly `<name>@tuturuuu.com`, else null. */
export function dayPlanStaffEmail(email: unknown): string | null {
  if (typeof email !== 'string' || !PRINTABLE_ASCII.test(email)) return null;
  const lower = email.toLowerCase();
  return STAFF_EMAIL.test(lower) ? lower : null;
}

/**
 * Who may read the Day plan: a current Auth user (loaded by id, never a
 * profile, cookie or token claim) whose confirmed email is exactly
 * `@tuturuuu.com`, compared case-insensitively, and who is not banned. The
 * shared staff check adds the confirmation, QA-account and Azure-tenant rules.
 */
export function canReadDayPlan(
  user: DayPlanViewer | null | undefined,
  now = Date.now()
) {
  if (!user) return false;
  // A ban ends access at once, even while a signed session is still valid.
  if (user.banned_until && !(Date.parse(user.banned_until) <= now))
    return false;
  const email = dayPlanStaffEmail(user.email);
  return email !== null && isVerifiedTuturuuuStaffSession({ ...user, email });
}
