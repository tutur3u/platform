import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

const REFERENCE_TABLES = {
  blocks: 'workspace_external_project_blocks',
  collections: 'workspace_external_project_collections',
  entries: 'workspace_external_project_entries',
} as const;

type ReferenceKind = keyof typeof REFERENCE_TABLES;

export async function assertWorkspaceExternalProjectReference(
  db: TypedSupabaseClient,
  kind: ReferenceKind,
  id: string | null | undefined,
  workspaceId: string
) {
  if (!id) return;
  const { data, error } = await db
    .from(REFERENCE_TABLES[kind])
    .select('id')
    .eq('id', id)
    .eq('ws_id', workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Referenced resource not found');
}

/** Every given reference must name a row of `workspaceId`; empty ones pass. */
export async function assertInWorkspace(
  db: TypedSupabaseClient,
  workspaceId: string,
  references: Partial<Record<ReferenceKind, string | null | undefined>>
) {
  for (const [kind, id] of Object.entries(references))
    await assertWorkspaceExternalProjectReference(
      db,
      kind as ReferenceKind,
      id,
      workspaceId
    );
}
