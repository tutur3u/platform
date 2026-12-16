import 'server-only';

import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import type { AdminAccessMode } from '@/lib/admin-access/sections';

/**
 * Changelog pages open on the root workspace only, for `manage_changelog`
 * there or for an active changelog grant allowing `mode`.
 */
export async function authorizeChangelogPage(
  wsId: string,
  mode: AdminAccessMode,
  path?: string
) {
  if (resolveWorkspaceId(wsId) !== ROOT_WORKSPACE_ID) return false;
  const access = await authorizeAdminSection({
    mode,
    path,
    root: async () => {
      const user = await getSatelliteAppSessionUser('infra');
      if (!user?.id) {
        return {
          ok: false as const,
          response: new Response(null, { status: 401 }),
        };
      }
      const permissions = await getPermissions({
        user,
        wsId: ROOT_WORKSPACE_ID,
      });
      return permissions?.containsPermission('manage_changelog')
        ? { ok: true as const }
        : { ok: false as const, response: new Response(null, { status: 403 }) };
    },
    section: 'changelog',
  });
  return access.ok;
}
