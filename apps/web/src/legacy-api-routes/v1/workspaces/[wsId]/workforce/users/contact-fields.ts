import { redactWorkspaceUser } from '@tuturuuu/users-core/lib/workspace-user-read-access';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';

// Contact fields that no workforce screen or contract needs.
const CONTACT_ONLY_FIELDS = [
  'archived_until',
  'balance',
  'created_by',
  'mail_blocked',
  'referred_by',
  'updated_by',
] as const;

/**
 * A workforce permission shows who someone is, so names and avatars stay.
 * Email, phone, national ID and the other private contact fields still need
 * the private contact permission.
 */
export function redactWorkforceContact<T extends object>(
  contact: T,
  permissions: Pick<PermissionsResult, 'containsPermission'>
) {
  const result = redactWorkspaceUser(contact, {
    containsPermission: (permission) =>
      permission === 'view_users_public_info' ||
      permissions.containsPermission(permission),
  });
  if (!permissions.containsPermission('view_users_private_info')) {
    for (const field of CONTACT_ONLY_FIELDS)
      Reflect.deleteProperty(result, field);
  }
  return result;
}
