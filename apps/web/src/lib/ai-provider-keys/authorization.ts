import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';

export function canManageWorkspaceAiProviderKeys(
  permissions: PermissionsResult
) {
  return (
    permissions.isWorkspaceAdmin === true &&
    permissions.containsPermission('manage_workspace_secrets')
  );
}
