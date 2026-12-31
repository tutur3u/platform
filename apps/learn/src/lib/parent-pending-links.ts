import { hasEducationEnabled } from '@tuturuuu/education-core/tulearn/service';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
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
    .select('*')
    .eq('parent_user_id', parentUserId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) throw error;

  const rows = (data ?? []).filter(
    (row) =>
      row.parent_user_id === parentUserId &&
      row.status === 'pending' &&
      row.learn_access !== false
  );
  if (rows.length === 0) return [];

  const workspaceIds = [...new Set<string>(rows.map((row) => row.ws_id))];
  const { data: workspaces, error: workspaceError } = await sbAdmin
    .from('workspaces')
    .select('id, name, deleted')
    .in('id', workspaceIds);
  if (workspaceError) throw workspaceError;

  const workspaceNames = new Map<string, string | null>();
  for (const workspace of workspaces ?? []) {
    if (
      workspace.deleted !== true &&
      (await isEducationEnabled(workspace.id))
    ) {
      workspaceNames.set(workspace.id, workspace.name?.trim() || null);
    }
  }

  const visible = rows.filter((row) => workspaceNames.has(row.ws_id));
  if (visible.length === 0) return [];

  const { data: active, error: activeError } = await sbAdmin
    .from('tulearn_parent_student_links')
    .select('*')
    .eq('parent_user_id', parentUserId)
    .eq('status', 'active')
    .in('ws_id', [...workspaceNames.keys()])
    .in('student_workspace_user_id', [
      ...new Set(visible.map((row) => row.student_workspace_user_id)),
    ]);
  if (activeError) throw activeError;

  // An active Learn link supersedes pending rows for the same workspace and
  // learner. A parent portal link does not open Learn, so it supersedes nothing.
  const seen = new Set(
    (active ?? [])
      .filter((row) => row.learn_access !== false)
      .map((row) => `${row.ws_id}:${row.student_workspace_user_id}`)
  );
  const links = visible.filter((row) => {
    const key = `${row.ws_id}:${row.student_workspace_user_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (links.length === 0) return [];

  const learners = await sbAdmin
    .from('workspace_users')
    .select('id, ws_id, display_name, full_name')
    .in(
      'id',
      links.map((row) => row.student_workspace_user_id)
    );
  if (learners.error) throw learners.error;

  const learnerNames = new Map(
    (learners.data ?? []).map((learner) => [
      `${learner.ws_id}:${learner.id}`,
      learner.display_name?.trim() || learner.full_name?.trim() || null,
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

export async function readParentPendingLinks(parentUserId: string) {
  const sbAdmin = await createAdminClient();
  return listPendingLinksForParent(sbAdmin, {
    isEducationEnabled: (wsId) => hasEducationEnabled(wsId, sbAdmin),
    parentUserId,
  });
}
