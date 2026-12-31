'use client';

import { useQuery } from '@tanstack/react-query';
import { checkWorkspacePermission } from '@tuturuuu/internal-api/settings';
import { useWorkspaceUser } from '@tuturuuu/ui/hooks/use-workspace-user';

/** Public templates need `manage_projects`; the API applies the same rule. */
export function useCanPublishTemplates(wsId: string, enabled: boolean) {
  const { data: workspaceUser } = useWorkspaceUser();
  const { data } = useQuery({
    queryKey: [
      'workspace-permission',
      wsId,
      'manage_projects',
      workspaceUser?.id,
    ],
    queryFn: async () =>
      (await checkWorkspacePermission(wsId, 'manage_projects')).hasPermission,
    enabled: enabled && Boolean(wsId && workspaceUser?.id),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  return data === true;
}
