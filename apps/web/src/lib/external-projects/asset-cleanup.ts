import { deleteWorkspaceStorageObjectByPath } from '@tuturuuu/storage-core/workspace-storage-provider';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isExternalProjectStoragePath } from './storage-path';

// Duplicates and synced entries can share an object. Only reclaim it once
// the entire mutation has succeeded and no asset in this workspace uses it.
export async function cleanupAssetPaths(
  db: TypedSupabaseClient,
  workspaceId: string,
  paths: Iterable<string>
) {
  for (const path of new Set(paths)) {
    if (!isExternalProjectStoragePath(path)) continue;
    const { data, error } = await db
      .from('workspace_external_project_assets')
      .select('id')
      .eq('ws_id', workspaceId)
      .eq('storage_path', path)
      .limit(1);
    if (error) throw new Error(error.message);
    if (data?.length === 0)
      await deleteWorkspaceStorageObjectByPath(workspaceId, path);
  }
}
