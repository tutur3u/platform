import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { readWorkspaceSecretValues } from '@tuturuuu/utils/workspace-secrets/read';
import { canReadWorkspaceTasks } from '@tuturuuu/utils/workspace-task-read-access';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import type {
  WikiSpaceRole,
  WikiSpaceVisibility,
} from '@tuturuuu/wiki-core/source';

/**
 * Thin reads behind the `workspace-item` access checks. Every read uses the
 * admin client with the actor or viewer id passed explicitly, so the answer
 * does not depend on whose cookie made the request; every read is scoped by
 * workspace id AND item id. A failed lookup throws (never reads as access).
 */

export type OfficeKind = 'sheet' | 'slides';

const admin = () => createAdminClient({ noCookie: true });

function fail(error: unknown): never {
  throw error instanceof Error
    ? error
    : new Error('Workspace item read failed');
}

export async function readWorkspace(wsId: string) {
  const db = await admin();
  const { data, error } = await db
    .from('workspaces')
    .select('personal, creator_id')
    .eq('id', wsId)
    .maybeSingle();
  if (error) fail(error);
  return data
    ? { personal: data.personal === true, creatorId: data.creator_id }
    : null;
}

/** Active MEMBER of the workspace (the owning apps' membership rule). */
export async function isWorkspaceMember(wsId: string, userId: string) {
  const membership = await verifyWorkspaceMembershipType({
    wsId,
    userId,
    supabase: await admin(),
  });
  if (membership.error === 'membership_lookup_failed')
    fail(new Error('Membership lookup failed'));
  return membership.ok;
}

export async function hasWorkspacePermission(
  wsId: string,
  userId: string,
  permission: 'manage_calendar' | 'manage_documents'
) {
  const db = await admin();
  const { data, error } = await db.rpc('has_workspace_permission', {
    p_ws_id: wsId,
    p_user_id: userId,
    p_permission: permission,
  });
  if (error) fail(error);
  return data === true;
}

export async function canReadTasks(wsId: string, userId: string) {
  const db = await admin();
  return canReadWorkspaceTasks(db, userId, wsId);
}

async function readOfficeFlagValue(wsId: string, kind: OfficeKind) {
  const db = await admin();
  const name = kind === 'sheet' ? 'ENABLE_SHEETS' : 'ENABLE_SLIDES';
  const rows = await readWorkspaceSecretValues(db, wsId, [name]);
  return rows[0]?.value ?? null;
}

/**
 * Inside Meet, Slides and Sheets default to enabled for all workspaces
 * (meeting creation is host-gated) and only an explicit `false` workspace
 * secret turns them off. Database read failures throw so callers fail closed.
 */
export async function officeKindEnabled(wsId: string, kind: OfficeKind) {
  if (!wsId.trim()) return false;
  const value = await readOfficeFlagValue(wsId, kind);
  return value?.trim().toLowerCase() !== 'false';
}

/**
 * Whether the standalone Office app (`apps/sheets`, `apps/slides`, Web Office
 * routes) accepts external links for this workspace. Standalone apps require
 * an explicit `true` secret; when false, Meet keeps the item in-meeting only.
 */
export async function standaloneOfficeKindEnabled(
  wsId: string,
  kind: OfficeKind
) {
  if (!wsId.trim()) return false;
  const value = await readOfficeFlagValue(wsId, kind);
  return value === 'true';
}

export async function readDocuments(wsId: string, ids: string[]) {
  const db = await admin();
  const { data, error } = await db
    .from('workspace_documents')
    .select('id, name')
    .eq('ws_id', wsId)
    .in('id', ids);
  if (error) fail(error);
  return (data ?? []).map((row) => ({ id: row.id, title: row.name ?? '' }));
}

interface OfficeItemRead {
  id: string;
  title: string | null;
  visibility: WikiSpaceVisibility;
  created_by: string | null;
}

/** The PostgREST calls used on office tables (absent from generated types). */
interface UntypedQuery extends PromiseLike<{ data: unknown; error: unknown }> {
  select(columns: string): UntypedQuery;
  eq(column: string, value: string): UntypedQuery;
  is(column: string, value: null): UntypedQuery;
  in(column: string, values: string[]): UntypedQuery;
  ilike(column: string, pattern: string): UntypedQuery;
  order(column: string, options: { ascending: boolean }): UntypedQuery;
  range(from: number, to: number): UntypedQuery;
}

async function officeDb() {
  // office_items lives in `private`, outside the generated types.
  const db = await admin();
  return db.schema('private') as unknown as {
    from(table: 'office_items' | 'office_item_members'): UntypedQuery;
  };
}

export async function readOfficeItems(
  wsId: string,
  kind: OfficeKind,
  ids: string[]
): Promise<OfficeItemRead[]> {
  const db = await officeDb();
  const { data, error } = await db
    .from('office_items')
    .select('id, title, visibility, created_by')
    .eq('ws_id', wsId)
    .eq('kind', kind)
    .is('archived_at', null)
    .in('id', ids);
  if (error) fail(error);
  return (data ?? []) as OfficeItemRead[];
}

export async function readOfficeRoles(userId: string, ids: string[]) {
  const roles = new Map<string, WikiSpaceRole>();
  if (ids.length === 0) return roles;
  const db = await officeDb();
  const { data, error } = await db
    .from('office_item_members')
    .select('item_id, role')
    .eq('user_id', userId)
    .in('item_id', ids);
  if (error) fail(error);
  for (const row of (data ?? []) as { item_id: string; role: WikiSpaceRole }[])
    roles.set(row.item_id, row.role);
  return roles;
}

/** Live tasks whose list's board belongs to `wsId`. */
export async function readTasks(wsId: string, ids: string[]) {
  const db = await admin();
  const { data, error } = await db
    .from('tasks')
    .select('id, name, task_lists!inner(workspace_boards!inner(ws_id))')
    .in('id', ids)
    .is('deleted_at', null)
    .eq('task_lists.workspace_boards.ws_id', wsId);
  if (error) fail(error);
  return ((data ?? []) as unknown as TaskRead[]).flatMap((row) =>
    row.task_lists?.workspace_boards?.ws_id === wsId
      ? [{ id: row.id, title: row.name }]
      : []
  );
}

interface TaskRead {
  id: string;
  name: string;
  task_lists: { workspace_boards: { ws_id: string } | null } | null;
}

/** Selects only id/title/is_encrypted: an encrypted title is never used. */
export async function readCalendarEvents(wsId: string, ids: string[]) {
  const db = await admin();
  const { data, error } = await db
    .from('workspace_calendar_events')
    .select('id, title, is_encrypted')
    .eq('ws_id', wsId)
    .in('id', ids);
  if (error) fail(error);
  return (data ?? []).map((row) => ({
    id: row.id,
    title: row.is_encrypted ? null : row.title,
  }));
}
