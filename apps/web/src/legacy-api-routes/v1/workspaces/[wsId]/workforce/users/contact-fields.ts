import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { redactWorkspaceUser } from '@tuturuuu/users-core/lib/workspace-user-read-access';

/**
 * A workforce permission shows who someone is, so names and avatars stay.
 * Email, phone, national ID and the other private contact fields still need
 * the private contact permission.
 */
export function redactWorkforceContact<T extends object>(
  contact: T,
  permissions: Pick<PermissionsResult, 'containsPermission'>
) {
  return redactWorkspaceUser(contact, {
    containsPermission: (permission) =>
      permission === 'view_users_public_info' ||
      permissions.containsPermission(permission),
  });
}
