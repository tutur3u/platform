import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type {
  CanonicalExternalProject,
  ExternalProjectAdapterKind,
  Json,
  WorkspaceExternalProjectBinding,
} from '@tuturuuu/types';
import { readWithRetry } from '@tuturuuu/utils/read-with-retry';
import {
  EXTERNAL_PROJECT_CANONICAL_ID_SECRET,
  EXTERNAL_PROJECT_ENABLED_SECRET,
} from './constants';

type AdminDb = TypedSupabaseClient;

export function getDefaultCanonicalExternalProjectId(
  adapter: ExternalProjectAdapterKind
) {
  return `${adapter}-main`;
}

/**
 * Read the enabled flag + canonical id for a workspace.
 *
 * The `workspace_external_project_bindings` table decides. The legacy
 * `workspace_secrets` pattern only applies when the workspace has no binding
 * row; a failed read never does.
 */
async function readWorkspaceExternalProjectBindingState(
  admin: AdminDb,
  workspaceId: string
): Promise<{
  canonicalId: string | null;
  enabled: boolean;
  settings: Json | null;
}> {
  const { data: binding, error: bindingError } = await readWithRetry(() =>
    admin
      .from('workspace_external_project_bindings')
      .select('canonical_project_id, is_enabled, settings')
      .eq('ws_id', workspaceId)
      .maybeSingle()
  );

  if (bindingError) {
    throw new Error(bindingError.message);
  }

  if (binding) {
    return {
      canonicalId: binding.canonical_project_id ?? null,
      enabled: binding.is_enabled === true,
      settings: binding.settings,
    };
  }

  const { data: secrets, error: secretsError } = await admin
    .from('workspace_secrets')
    .select('name, value')
    .eq('ws_id', workspaceId)
    .in('name', [
      EXTERNAL_PROJECT_ENABLED_SECRET,
      EXTERNAL_PROJECT_CANONICAL_ID_SECRET,
    ]);

  if (secretsError) {
    throw new Error(secretsError.message);
  }

  return {
    canonicalId:
      secrets?.find(
        (secret) => secret.name === EXTERNAL_PROJECT_CANONICAL_ID_SECRET
      )?.value ?? null,
    enabled:
      secrets?.some(
        (secret) =>
          secret.name === EXTERNAL_PROJECT_ENABLED_SECRET &&
          secret.value === 'true'
      ) ?? false,
    settings: null,
  };
}

export async function resolveWorkspaceExternalProjectBinding(
  workspaceId: string,
  db?: AdminDb
): Promise<WorkspaceExternalProjectBinding> {
  const admin = db ?? ((await createAdminClient()) as TypedSupabaseClient);

  const { canonicalId, enabled, settings } =
    await readWorkspaceExternalProjectBindingState(admin, workspaceId);

  let canonicalProject: CanonicalExternalProject | null = null;

  if (canonicalId) {
    // Without its project an enabled site would look switched off.
    const { data, error } = await readWithRetry(() =>
      admin
        .from('canonical_external_projects')
        .select('*')
        .eq('id', canonicalId)
        .maybeSingle()
    );
    if (error) throw new Error(error.message);

    canonicalProject = data;
  }

  return {
    adapter: canonicalProject?.adapter ?? null,
    canonical_id: canonicalId,
    canonical_project:
      enabled && canonicalProject?.is_active ? canonicalProject : null,
    enabled:
      enabled && Boolean(canonicalId) && Boolean(canonicalProject?.is_active),
    settings,
    workspace_id: workspaceId,
  };
}
