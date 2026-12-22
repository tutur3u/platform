type PrivateDetails = { email?: string | null; timezone?: string | null };

export type PrivateDetailsRelation =
  | PrivateDetails
  | PrivateDetails[]
  | null
  | undefined;

/**
 * Reads an embedded `user_private_details` relation, which arrives as one
 * object or as a list depending on how the relation is detected.
 */
export function readPrivateDetails(
  relation: PrivateDetailsRelation
): PrivateDetails | null {
  return (Array.isArray(relation) ? relation[0] : relation) ?? null;
}
