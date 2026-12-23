import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

type Permissions = {
  containsPermission: (permission: 'publish_external_projects') => boolean;
  membershipType?: string | null;
};

/**
 * What the published-credits switch needs, or null when this person may not
 * use it. The rule is the one in the credits-policy route. The route and its
 * database function check again on every change; this only decides visibility.
 */
export async function readPublicCreditsSwitch(
  wsId: string,
  permissions: Permissions
) {
  if (
    permissions.membershipType !== 'MEMBER' ||
    !permissions.containsPermission('publish_external_projects')
  )
    return null;
  const admin = (await createAdminClient()) as TypedSupabaseClient;
  const { data: binding, error } = await admin
    .from('workspace_external_project_bindings')
    .select('canonical_project_id, public_credits_enabled')
    .eq('ws_id', wsId)
    .eq('is_enabled', true)
    .maybeSingle();
  if (error || !binding?.canonical_project_id) return null;
  // The public route serves credits for custom sites only.
  const { data: project, error: projectError } = await admin
    .from('canonical_external_projects')
    .select('id')
    .eq('id', binding.canonical_project_id)
    .eq('adapter', 'custom')
    .eq('is_active', true)
    .maybeSingle();
  if (projectError || !project) return null;
  return {
    // The production address, whichever host shows this page.
    address: `https://tuturuuu.com/api/v1/workspaces/${wsId}/external-projects/delivery/credits`,
    initialEnabled: binding.public_credits_enabled,
    project: project.id,
  };
}
