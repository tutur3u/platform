import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { hasVerifiedStudentBinding } from '@/lib/parent-links';

/**
 * What a parent sees about a link workspace staff proposed for them. It names
 * the learner only by display name so the parent can recognise their child;
 * contact details and internal identifiers stay with the workspace.
 */
export interface ParentPendingLink {
  createdAt: string;
  id: string;
  learnerName: string | null;
  /** False when the learner's account was re-linked after the proposal. */
  verifiable: boolean;
  workspaceId: string;
  workspaceName: string | null;
}

/**
 * Pending links addressed to `parentUserId` in education-enabled workspaces.
 * Only the parent's own rows are read, and listing them grants nothing.
 */
export async function listPendingLinksForParent(
  sbAdmin: TypedSupabaseClient,
  {
    isEducationEnabled,
    parentUserId,
  }: {
    isEducationEnabled: (wsId: string) => Promise<boolean>;
    parentUserId: string;
  }
): Promise<ParentPendingLink[]> {
  const { data, error } = await sbAdmin
    .from('tulearn_parent_student_links')
    .select(
      'id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, created_at'
    )
    .eq('parent_user_id', parentUserId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) throw error;

  const rows = (data ?? []).filter(
    (row) => row.parent_user_id === parentUserId && row.status === 'pending'
  );
  if (rows.length === 0) return [];

  const workspaceIds = [...new Set<string>(rows.map((row) => row.ws_id))];
  const enabled = new Set<string>();
  for (const wsId of workspaceIds) {
    if (await isEducationEnabled(wsId)) enabled.add(wsId);
  }

  const visible = rows.filter((row) => enabled.has(row.ws_id));
  // Older duplicates of a pending proposal grant nothing; show one per learner.
  const seen = new Set<string>();
  const links = visible.filter((row) => {
    const key = `${row.ws_id}:${row.student_workspace_user_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (links.length === 0) return [];

  const [learners, workspaces] = await Promise.all([
    sbAdmin
      .from('workspace_users')
      .select('id, ws_id, display_name, full_name')
      .in(
        'id',
        links.map((row) => row.student_workspace_user_id)
      ),
    sbAdmin
      .from('workspaces')
      .select('id, name')
      .in('id', [...enabled]),
  ]);
  if (learners.error) throw learners.error;
  if (workspaces.error) throw workspaces.error;

  const learnerNames = new Map(
    (learners.data ?? []).map((learner) => [
      `${learner.ws_id}:${learner.id}`,
      learner.display_name?.trim() || learner.full_name?.trim() || null,
    ])
  );
  const workspaceNames = new Map(
    (workspaces.data ?? []).map((workspace) => [
      workspace.id,
      workspace.name?.trim() || null,
    ])
  );

  return Promise.all(
    links.map(async (row) => ({
      createdAt: row.created_at,
      id: row.id,
      learnerName:
        learnerNames.get(`${row.ws_id}:${row.student_workspace_user_id}`) ??
        null,
      verifiable: await hasVerifiedStudentBinding(sbAdmin, {
        studentPlatformUserId: row.student_platform_user_id,
        studentWorkspaceUserId: row.student_workspace_user_id,
        wsId: row.ws_id,
      }),
      workspaceId: row.ws_id,
      workspaceName: workspaceNames.get(row.ws_id) ?? null,
    }))
  );
}
