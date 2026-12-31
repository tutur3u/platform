import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { deduplicateCalendarEvents } from '@tuturuuu/utils/calendar-event-deduplication';
import { readShownEvents } from '@tuturuuu/utils/calendar-shown-events';
import type {
  WikiSpaceRole,
  WikiSpaceVisibility,
} from '@tuturuuu/wiki-core/source';

/**
 * Page reads for the workspace item picker. Callers run the owning app's
 * workspace-level check first; every read is scoped to the meeting's
 * workspace and returns at most `limit + 1` rows (the extra row only says a
 * next page exists). A failed read throws.
 */

export interface PickerRow {
  itemId: string;
  title: string;
  date?: string;
}

export interface PageInput {
  wsId: string;
  /** Already escaped ILIKE pattern, or null for no filter. */
  pattern: string | null;
  offset: number;
  limit: number;
}

const admin = () => createAdminClient({ noCookie: true });

/** Rows read before a page, so a copy of an event listed there is recognised. */
const EVENT_LOOK_BACK = 50;

function fail(error: unknown): never {
  throw error instanceof Error
    ? error
    : new Error('Workspace item list failed');
}

/** ILIKE pattern for a search term, with %, _ and \ escaped. */
export function containsPattern(term: string) {
  return `%${term.replace(/[\\%_]/gu, (char) => `\\${char}`)}%`;
}

export async function listDocuments(input: PageInput): Promise<PickerRow[]> {
  const db = await admin();
  let query = db
    .from('workspace_documents')
    .select('id, name')
    .eq('ws_id', input.wsId);
  if (input.pattern) query = query.ilike('name', input.pattern);
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .range(input.offset, input.offset + input.limit);
  if (error) fail(error);
  return (data ?? []).map((row) => ({ itemId: row.id, title: row.name ?? '' }));
}

export interface OfficePageRow {
  id: string;
  title: string | null;
  visibility: WikiSpaceVisibility;
}

interface UntypedQuery extends PromiseLike<{ data: unknown; error: unknown }> {
  select(columns: string): UntypedQuery;
  eq(column: string, value: string): UntypedQuery;
  is(column: string, value: null): UntypedQuery;
  in(column: string, values: string[]): UntypedQuery;
  ilike(column: string, pattern: string): UntypedQuery;
  order(column: string, options: { ascending: boolean }): UntypedQuery;
  range(from: number, to: number): UntypedQuery;
}

/** The private office tables are not in the generated types. */
async function officeDb() {
  const db = await admin();
  return db.schema('private') as unknown as {
    from(name: 'office_items' | 'office_item_members'): UntypedQuery;
  };
}

export async function listOfficeItems(
  input: PageInput & { kind: 'sheet' | 'slides' }
): Promise<OfficePageRow[]> {
  let query = (await officeDb())
    .from('office_items')
    .select('id, title, visibility')
    .eq('ws_id', input.wsId)
    .eq('kind', input.kind)
    .is('archived_at', null);
  if (input.pattern) query = query.ilike('title', input.pattern);
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .range(input.offset, input.offset + input.limit);
  if (error) fail(error);
  return (data ?? []) as OfficePageRow[];
}

export async function listOfficeRoles(userId: string, ids: string[]) {
  const roles = new Map<string, WikiSpaceRole>();
  if (ids.length === 0) return roles;
  const { data, error } = await (
    await officeDb()
  )
    .from('office_item_members')
    .select('item_id, role')
    .eq('user_id', userId)
    .in('item_id', ids);
  if (error) fail(error);
  for (const row of (data ?? []) as { item_id: string; role: WikiSpaceRole }[])
    roles.set(row.item_id, row.role);
  return roles;
}

export async function listTasks(input: PageInput): Promise<PickerRow[]> {
  const db = await admin();
  let query = db
    .from('tasks')
    .select('id, name, task_lists!inner(workspace_boards!inner(ws_id))')
    .is('deleted_at', null)
    .eq('task_lists.workspace_boards.ws_id', input.wsId);
  if (input.pattern) query = query.ilike('name', input.pattern);
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .range(input.offset, input.offset + input.limit);
  if (error) fail(error);
  return (
    (data ?? []) as unknown as {
      id: string;
      name: string;
      task_lists: { workspace_boards: { ws_id: string } | null } | null;
    }[]
  ).flatMap((row) =>
    row.task_lists?.workspace_boards?.ws_id === input.wsId
      ? [{ itemId: row.id, title: row.name }]
      : []
  );
}

/**
 * Unencrypted events that overlap (from, to), also those already running;
 * encrypted titles never list. An event stored once per source is listed once,
 * as in Calendar, so a page can hold fewer than `limit` rows; `more` counts
 * the stored ones.
 */
export async function listCalendarEvents(
  input: PageInput & { from: string; to: string }
): Promise<{ rows: PickerRow[]; more: boolean }> {
  const db = await admin();
  const first = Math.max(0, input.offset - EVENT_LOOK_BACK);
  const { data, error } = await readShownEvents(
    () => db,
    {
      limit: input.offset - first + input.limit + 1,
      offset: first,
      wsId: input.wsId,
    },
    (from, to) => {
      let query = db
        .from('workspace_calendar_events')
        .select(
          'id, title, start_at, end_at, description, location, provider, external_calendar_id, external_event_id, google_calendar_id, google_event_id, scheduling_metadata'
        )
        .eq('ws_id', input.wsId)
        .eq('is_encrypted', false)
        .lt('start_at', input.to)
        .gt('end_at', input.from);
      if (input.pattern) query = query.ilike('title', input.pattern);
      return query
        .order('start_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to);
    }
  );
  if (error) fail(error);
  const stored = data ?? [];
  const end = input.offset - first + input.limit;
  const page = new Set(
    stored.slice(input.offset - first, end).map((row) => row.id)
  );
  return {
    rows: deduplicateCalendarEvents(stored.slice(0, end))
      .filter((row) => page.has(row.id))
      .map((row) => ({
        itemId: row.id,
        title: row.title,
        date: row.start_at,
      })),
    more: stored.length > end,
  };
}
