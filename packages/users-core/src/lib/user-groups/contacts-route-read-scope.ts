import { verifyAppSessionRequest } from '@tuturuuu/auth/app-session-core';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { resolveRequestActorAuthUid } from './route-helpers';

export function getContactsGroupRequestActor(request: Request) {
  const session = verifyAppSessionRequest(request, { targetApp: 'contacts' });
  return session.ok ? session.claims.sub : null;
}

export async function getGroupRouteReadScope(
  request: Request,
  permissions: PermissionsResult,
  resolvedActorId?: string
) {
  if (!permissions.withoutPermission('view_user_groups')) return null;

  const actorId = getContactsGroupRequestActor(request);
  if (
    !actorId ||
    actorId !== (resolvedActorId ?? (await resolveRequestActorAuthUid(request)))
  ) {
    return [];
  }
  const { getContactsGroupReadScope } = await import('./contacts-read-scope');
  return getContactsGroupReadScope(permissions, actorId);
}

/**
 * A member change needs a group the caller can see: any group with
 * `view_user_groups` or `manage_courses`, else only the groups they manage.
 */
export async function canReachGroupForMemberChange(
  request: Request,
  permissions: PermissionsResult,
  groupId: string,
  actorId: string
) {
  if (permissions.containsPermission('manage_courses')) return true;
  const groupIds = await getGroupRouteReadScope(request, permissions, actorId);
  return groupIds === null || groupIds.includes(groupId);
}
