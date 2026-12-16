import 'server-only';
import type {
  OfficeContent,
  OfficeRole,
  OfficeVisibility,
} from '@tuturuuu/internal-api/office';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types/db';
import type { OfficeKind } from './queries';

export interface DocumentDetailRow {
  id: string;
  name: string;
  content: string | null;
  is_public: boolean;
  updated_at: string | null;
  created_at: string | null;
}

export interface OfficeItemDetailRow {
  id: string;
  ws_id: string;
  kind: OfficeKind;
  title: string;
  content: OfficeContent;
  content_schema: 'sheet' | 'slides' | null;
  content_schema_version: number;
  revision: number;
  visibility: OfficeVisibility;
  created_by: string | null;
  updated_at: string;
}

export interface OfficeMemberDetail {
  userId: string;
  displayName: string;
  role: OfficeRole;
}

export interface WorkspaceShareMember {
  userId: string;
  displayName: string;
}

type OfficeQuery<T> = PromiseLike<{ data: T | null; error: unknown }> & {
  select(columns: string): OfficeQuery<T>;
  eq(column: string, value: string): OfficeQuery<T>;
  is(column: string, value: null): OfficeQuery<T>;
  order(column: string): OfficeQuery<T>;
  maybeSingle(): PromiseLike<{ data: T | null; error: unknown }>;
  single(): PromiseLike<{ data: T | null; error: unknown }>;
};

type OfficeDb = {
  from(table: 'office_items'): {
    select(columns: string): OfficeQuery<OfficeItemDetailRow>;
    update(patch: Record<string, unknown>): OfficeQuery<unknown>;
  };
  from(table: 'office_item_members'): {
    select(
      columns: string
    ): OfficeQuery<{ user_id: string; role: OfficeRole }[]>;
    upsert(row: {
      item_id: string;
      user_id: string;
      role: 'viewer' | 'editor';
    }): PromiseLike<{ error: unknown }>;
    delete(): OfficeQuery<unknown>;
  };
  rpc(
    name: 'office_create_item' | 'office_save_item',
    args: Record<string, unknown>
  ): { single(): PromiseLike<{ data: unknown; error: unknown }> };
};

const admin = () => createAdminClient({ noCookie: true });

async function officeDb() {
  const db = await admin();
  return db.schema('private') as unknown as OfficeDb;
}

function normalizeDocContent(content: Json | null | undefined): string | null {
  if (content === null || content === undefined) return null;
  return typeof content === 'string' ? content : JSON.stringify(content);
}

function fail(
  error: unknown,
  fallback = 'Workspace item operation failed'
): never {
  throw error instanceof Error ? error : new Error(fallback);
}

function isMissingDocColumn(
  error: { code?: string; message?: string } | null,
  column: 'owner_id' | 'updated_at'
) {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST200') {
    return new RegExp(
      `column (?:(?:"?workspace_documents"?)\\.)?"?${column}"?`,
      'i'
    ).test(error.message ?? '');
  }
  if (error.code === 'PGRST204') {
    return new RegExp(`'${column}' column of 'workspace_documents'`, 'i').test(
      error.message ?? ''
    );
  }
  return false;
}

export async function readDocumentDetail(
  wsId: string,
  docId: string
): Promise<DocumentDetailRow | null> {
  const db = await admin();
  const { data, error } = await db
    .from('workspace_documents')
    .select('id, name, content, is_public, updated_at, created_at')
    .eq('ws_id', wsId)
    .eq('id', docId)
    .maybeSingle();
  if (error && isMissingDocColumn(error, 'updated_at')) {
    const legacy = await db
      .from('workspace_documents')
      .select('id, name, content, is_public, created_at')
      .eq('ws_id', wsId)
      .eq('id', docId)
      .maybeSingle();
    if (legacy.error) fail(legacy.error);
    if (!legacy.data) return null;
    return {
      id: legacy.data.id,
      name: legacy.data.name ?? '',
      content: normalizeDocContent(legacy.data.content),
      is_public: legacy.data.is_public === true,
      updated_at: legacy.data.created_at ?? null,
      created_at: legacy.data.created_at ?? null,
    };
  }
  if (error) fail(error);
  if (!data) return null;
  return {
    id: data.id,
    name: data.name ?? '',
    content: normalizeDocContent(data.content),
    is_public: data.is_public === true,
    updated_at: data.updated_at ?? data.created_at ?? null,
    created_at: data.created_at ?? null,
  };
}

export async function createDocument(
  wsId: string,
  actorId: string,
  name: string
): Promise<{ id: string; title: string }> {
  const db = await admin();
  const initial = await db
    .from('workspace_documents')
    .insert({
      ws_id: wsId,
      name,
      content: '',
      is_public: false,
      owner_id: actorId,
    })
    .select('id, name')
    .single();
  if (initial.error && isMissingDocColumn(initial.error, 'owner_id')) {
    const legacy = await db
      .from('workspace_documents')
      .insert({ ws_id: wsId, name, content: '', is_public: false })
      .select('id, name')
      .single();
    if (legacy.error || !legacy.data) fail(legacy.error);
    return { id: legacy.data.id, title: legacy.data.name ?? name };
  }
  if (initial.error || !initial.data) fail(initial.error);
  return { id: initial.data.id, title: initial.data.name ?? name };
}

export type DocumentUpdateResult =
  | { status: 'saved'; updatedAt: string | null }
  | { status: 'conflict'; updatedAt: string | null }
  | { status: 'room_active' }
  | { status: 'not_found' };

export async function updateDocumentContent(
  wsId: string,
  docId: string,
  input: { name?: string; content?: string; baseUpdatedAt?: string }
): Promise<DocumentUpdateResult> {
  const db = await admin();
  const patch: { name?: string; content?: string } = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.content !== undefined) patch.content = input.content;

  let query = db
    .from('workspace_documents')
    .update(patch)
    .eq('ws_id', wsId)
    .eq('id', docId);
  if (input.baseUpdatedAt) query = query.eq('updated_at', input.baseUpdatedAt);

  const { data, error } = await query.select('id, updated_at').maybeSingle();
  if (error?.code === 'TD001') return { status: 'room_active' };
  if (error) fail(error);
  if (data) return { status: 'saved', updatedAt: data.updated_at ?? null };

  if (input.baseUpdatedAt) {
    const { data: current, error: readError } = await db
      .from('workspace_documents')
      .select('updated_at')
      .eq('ws_id', wsId)
      .eq('id', docId)
      .maybeSingle();
    if (readError) fail(readError);
    if (!current) return { status: 'not_found' };
    return { status: 'conflict', updatedAt: current.updated_at ?? null };
  }
  return { status: 'not_found' };
}

export async function readOfficeItemDetail(
  wsId: string,
  kind: OfficeKind,
  itemId: string
): Promise<OfficeItemDetailRow | null> {
  const db = await officeDb();
  const { data, error } = await db
    .from('office_items')
    .select(
      'id, ws_id, kind, title, content, content_schema, content_schema_version, revision, visibility, created_by, updated_at'
    )
    .eq('ws_id', wsId)
    .eq('kind', kind)
    .eq('id', itemId)
    .is('archived_at', null)
    .maybeSingle();
  if (error) fail(error);
  return (data as OfficeItemDetailRow | null) ?? null;
}

export async function createOfficeItem(
  wsId: string,
  kind: OfficeKind,
  actorId: string,
  title: string,
  visibility: 'workspace' | 'restricted'
): Promise<{ id: string; title: string }> {
  const db = await officeDb();
  const { data, error } = await db
    .rpc('office_create_item', {
      p_ws_id: wsId,
      p_kind: kind,
      p_parent_id: null,
      p_title: title,
      p_content: null,
      p_content_schema_version: 1,
      p_visibility: visibility,
      p_actor: actorId,
    })
    .single();
  if (error || !data) fail(error, 'Office item create failed');
  const row = data as { id: string; title?: string | null };
  return { id: row.id, title: row.title ?? title };
}

export type OfficeSaveItemResult =
  | { status: 'saved'; revision: number }
  | { status: 'conflict'; currentRevision: number }
  | { status: 'not_found' };

export async function saveOfficeItemContent(
  wsId: string,
  itemId: string,
  actorId: string,
  input: {
    content: OfficeContent;
    contentSchemaVersion: number;
    baseRevision: number;
  }
): Promise<OfficeSaveItemResult> {
  const db = await officeDb();
  const { data, error } = await db
    .rpc('office_save_item', {
      p_ws_id: wsId,
      p_item_id: itemId,
      p_base_revision: input.baseRevision,
      p_actor: actorId,
      p_content: input.content as Json,
      p_content_schema_version: input.contentSchemaVersion,
      p_message: null,
      p_checkpoint: false,
    })
    .single();
  if (error) fail(error);
  const result = data as {
    status?: string;
    revision?: number | null;
  } | null;
  if (!result || result.status === 'not_found') return { status: 'not_found' };
  if (result.status === 'conflict' && typeof result.revision === 'number') {
    return { status: 'conflict', currentRevision: result.revision };
  }
  if (result.status === 'saved' && typeof result.revision === 'number') {
    return { status: 'saved', revision: result.revision };
  }
  fail(new Error('Office save returned unexpected state'));
}

export async function updateOfficeItemTitle(
  wsId: string,
  itemId: string,
  actorId: string,
  title: string
) {
  const db = await officeDb();
  const { error } = await db
    .from('office_items')
    .update({
      title,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    })
    .eq('ws_id', wsId)
    .eq('id', itemId)
    .is('archived_at', null);
  if (error) fail(error);
}

export async function updateOfficeItemVisibility(
  wsId: string,
  itemId: string,
  actorId: string,
  visibility: 'restricted' | 'workspace'
) {
  const db = await officeDb();
  const { error } = await db
    .from('office_items')
    .update({
      visibility,
      // Clearing share_token matches Web's updateOfficeItem rule for non-public items.
      share_token: null,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    })
    .eq('ws_id', wsId)
    .eq('id', itemId)
    .is('archived_at', null);
  if (error) fail(error);
}

export async function listOfficeItemMembers(
  itemId: string
): Promise<OfficeMemberDetail[]> {
  const db = await officeDb();
  const { data, error } = await db
    .from('office_item_members')
    .select('user_id, role')
    .eq('item_id', itemId)
    .order('user_id');
  if (error) fail(error);
  const rows = (data ?? []) as { user_id: string; role: OfficeRole }[];
  if (rows.length === 0) return [];
  const names = await readDisplayNames(rows.map((row) => row.user_id));
  return rows.map((row) => ({
    userId: row.user_id,
    displayName: names.get(row.user_id) ?? '',
    role: row.role,
  }));
}

export async function listWorkspaceMembersForSharing(
  wsId: string
): Promise<WorkspaceShareMember[]> {
  const db = await admin();
  const { data, error } = await db
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .eq('type', 'MEMBER')
    .limit(200);
  if (error) fail(error);
  const ids = (data ?? [])
    .map((row) => row.user_id)
    .filter((id): id is string => typeof id === 'string');
  if (ids.length === 0) return [];
  const names = await readDisplayNames(ids);
  return ids
    .map((userId) => ({
      userId,
      displayName: names.get(userId) ?? '',
    }))
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
}

async function readDisplayNames(userIds: string[]) {
  const db = await admin();
  const unique = [...new Set(userIds)];
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data, error } = await db
    .from('users')
    .select('id, display_name')
    .in('id', unique);
  if (error) fail(error);
  for (const row of data ?? []) {
    map.set(row.id, (row.display_name ?? '').trim());
  }
  return map;
}

export async function upsertOfficeItemMember(
  itemId: string,
  userId: string,
  role: 'viewer' | 'editor'
) {
  const db = await officeDb();
  const { error } = await db
    .from('office_item_members')
    .upsert({ item_id: itemId, user_id: userId, role });
  if (error) fail(error);
}

export async function deleteOfficeItemMember(itemId: string, userId: string) {
  const db = await officeDb();
  const { error } = await db
    .from('office_item_members')
    .delete()
    .eq('item_id', itemId)
    .eq('user_id', userId);
  if (error) fail(error);
}
