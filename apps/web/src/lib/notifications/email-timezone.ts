import { isValidTimezone } from '@tuturuuu/utils/timezone';

type PrivateDetails = { timezone?: string | null };

/**
 * Reads the saved zone from an embedded `user_private_details` relation, which
 * arrives as one object or as a list depending on how the relation is detected.
 */
export function readSavedTimezone(
  details: PrivateDetails | PrivateDetails[] | null | undefined
): string | null {
  const row = Array.isArray(details) ? details[0] : details;
  return row?.timezone ?? null;
}

/**
 * Returns the first usable zone, in order of preference. Empty, 'auto' and
 * invalid values count as not saved. Without a usable zone it returns
 * undefined, and the email uses the server's zone.
 */
export function resolveEmailTimezone(
  ...candidates: Array<string | null | undefined>
): string | undefined {
  return (
    candidates.find(
      (zone) => zone && zone !== 'auto' && isValidTimezone(zone)
    ) ?? undefined
  );
}
