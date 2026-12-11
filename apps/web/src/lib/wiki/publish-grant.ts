import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isAdminImpliedPermission } from '@tuturuuu/utils/creator-grant-permissions';
import { isManagedPublicWikiSlug } from '@tuturuuu/wiki-core/source';

/**
 * Root public documentation is published by editing it. Workspace default
 * permissions never grant edit or management on these spaces.
 */
export function isPublicDocsSpace(wsId: string, slug: string) {
  return wsId === ROOT_WORKSPACE_ID && isManagedPublicWikiSlug(slug);
}

/**
 * Whether `userId` holds `manage_documents` in `wsId` as the workspace creator
 * or through a role. A grant that cannot be verified counts as not held.
 */
export async function holdsManageDocumentsByGrant(
  wsId: string,
  userId: string,
  rootAdminOnly = false
): Promise<boolean> {
  try {
    const db = await createAdminClient({ noCookie: true });
    const workspace = await db
      .from('workspaces')
      .select('creator_id')
      .eq('id', wsId)
      .single();
    if (workspace.error) return unverified(workspace.error.code);
    if (workspace.data.creator_id === userId) return true;

    // Publishing relies on the active-role function alone. Reading raw role rows
    // when it is unavailable would trust grants the database has not evaluated.
    const roles = await db
      .schema('private')
      .rpc('workspace_active_role_permissions', {
        p_ws_id: wsId,
        p_user_id: userId,
      });
    if (roles.error) return unverified(roles.error.code);
    const granted = roles.data ?? [];
    if (rootAdminOnly) return granted.includes('admin');
    return (
      granted.includes('manage_documents') ||
      (granted.includes('admin') &&
        isAdminImpliedPermission('manage_documents'))
    );
  } catch {
    return unverified();
  }
}

function unverified(code?: string) {
  console.error('Wiki publish grant lookup failed', code);
  return false;
}
