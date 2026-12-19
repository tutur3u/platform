'use client';

import { useQuery } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { getWorkspaceAppAccess } from '@tuturuuu/internal-api/settings';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import type {
  LaunchableApp,
  LaunchableWorkspace,
} from '@tuturuuu/utils/launchable-apps';

/**
 * Access to each app for the current actor and workspace. With
 * `keepDuringRefetch`, a background refetch keeps the last answer instead of
 * reporting `checking`, so persistent surfaces do not flicker.
 */
export function useAppsLauncherAccess(
  open: boolean,
  workspace?: LaunchableWorkspace | null,
  { keepDuringRefetch = false }: { keepDuringRefetch?: boolean } = {}
) {
  const actor = useWorkspaceActor();
  const workspaceId = workspace?.id ?? 'personal';
  const access = useQuery({
    enabled: open && Boolean(actor),
    queryKey: ['apps-launcher-access', actor?.actorId, workspaceId],
    queryFn: async () => {
      if (!actor) throw new Error('Workspace actor required');
      actor.assertActive();
      const result = await getWorkspaceAppAccess(workspaceId);
      actor.assertActive();
      return result;
    },
    retry: false,
    gcTime: 0,
  });

  return (app: LaunchableApp) => {
    const needsAccess =
      Boolean(app.workspacePathResolver && workspace) ||
      app.defaultPath.startsWith('/personal') ||
      app.slug === 'mail' ||
      app.slug === 'ai';
    if (!needsAccess) return 'allowed';
    if (!actor) return 'blocked';
    if (access.isFetching && !(keepDuringRefetch && access.data))
      return 'checking';
    if (
      access.error instanceof InternalApiError &&
      [401, 403].includes(access.error.status)
    )
      return 'blocked';
    if (access.isError || !access.data) return 'unavailable';
    return access.data.available.includes(app.slug) ? 'allowed' : 'blocked';
  };
}
