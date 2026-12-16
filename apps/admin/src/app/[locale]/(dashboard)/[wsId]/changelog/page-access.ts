import 'server-only';

import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import type { AdminAccessMode } from '@/lib/admin-access/sections';

/**
 * Changelog pages open for `manage_changelog` on the workspace, or for an
 * active changelog grant allowing `mode`.
 */
export async function authorizeChangelogPage(
  wsId: string,
  mode: AdminAccessMode
) {
  const access = await authorizeAdminSection({
    mode,
    root: async () => {
      const permissions = await getPermissions({ wsId });
      return permissions?.containsPermission('manage_changelog')
        ? { ok: true as const }
        : { ok: false as const, response: new Response(null, { status: 403 }) };
    },
    section: 'changelog',
  });
  return access.ok;
}
