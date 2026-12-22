import { isValidTimezone } from '@tuturuuu/utils/timezone';

import {
  type PrivateDetailsRelation,
  readPrivateDetails,
} from './private-details';

/** Reads the saved zone from an embedded `user_private_details` relation. */
export function readSavedTimezone(
  details: PrivateDetailsRelation
): string | null {
  return readPrivateDetails(details)?.timezone ?? null;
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
