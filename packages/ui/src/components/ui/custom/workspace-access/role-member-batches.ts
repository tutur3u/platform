import { addRoleMembers } from '@tuturuuu/internal-api/roles';

/** The role members endpoint refuses more people than this in one request. */
export const MAX_ROLE_MEMBERS_PER_REQUEST = 100;

/** Some batches may have been saved before one failed. */
export class RoleMembersIncompleteError extends Error {
  constructor(
    readonly addedCount: number,
    readonly totalCount: number,
    cause: unknown
  ) {
    super(
      cause instanceof Error
        ? cause.message
        : 'Role members were not all added',
      { cause }
    );
    this.name = 'RoleMembersIncompleteError';
  }
}

/** Adds members one batch at a time and stops at the first failure. */
export async function addRoleMembersInBatches(
  workspaceId: string,
  roleId: string,
  memberIds: string[]
) {
  const uniqueIds = [...new Set(memberIds)];

  for (
    let start = 0;
    start < uniqueIds.length;
    start += MAX_ROLE_MEMBERS_PER_REQUEST
  ) {
    try {
      await addRoleMembers(
        workspaceId,
        roleId,
        uniqueIds.slice(start, start + MAX_ROLE_MEMBERS_PER_REQUEST)
      );
    } catch (error) {
      throw new RoleMembersIncompleteError(start, uniqueIds.length, error);
    }
  }
}
