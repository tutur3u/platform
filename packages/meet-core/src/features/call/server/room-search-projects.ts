import 'server-only';
import type { createAdminClient } from '@tuturuuu/supabase/next/server';

type Db = Awaited<ReturnType<typeof createAdminClient>>;

/**
 * The most linked projects the web search guard reads for one meeting. A
 * meeting with more turns Search off: the guard never runs on part of them.
 */
export const SEARCH_PROJECT_LINK_LIMIT = 1000;
const LINK_PAGE = 200;
const PROJECT_CHUNK = 100;

/**
 * Whether ROWS are exactly the REQUESTED ids, each once. A missing row would
 * leave a name out of the guard; an extra or repeated row means the read did
 * not answer what was asked.
 */
function exactRows(requested: string[], rows: Array<{ id: unknown }>) {
  const wanted = new Set(requested);
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row.id !== 'string' || !wanted.has(row.id) || seen.has(row.id))
      return false;
    seen.add(row.id);
  }
  return seen.size === wanted.size;
}

/**
 * Every project id linked to the meeting, read page by page in project id
 * order (keyset paging, so a link removed between pages shifts nothing).
 * Undefined when a page fails or the meeting has more than
 * SEARCH_PROJECT_LINK_LIMIT links.
 */
async function readLinkedProjectIds(
  db: Db,
  meeting: { id: string; ws_id: string }
) {
  const ids: string[] = [];
  for (;;) {
    let query = db
      .schema('private')
      .from('task_project_links')
      .select('project_id')
      .eq('ws_id', meeting.ws_id)
      .eq('entity_kind', 'meeting')
      .eq('entity_id', meeting.id);
    const last = ids.at(-1);
    if (last) query = query.gt('project_id', last);
    const page = await query
      .order('project_id', { ascending: true })
      .limit(LINK_PAGE);
    if (page.error || !Array.isArray(page.data)) return undefined;
    const rows = page.data as Array<{ project_id: string }>;
    ids.push(...rows.map((link) => link.project_id));
    if (ids.length > SEARCH_PROJECT_LINK_LIMIT) return undefined;
    if (rows.length < LINK_PAGE) return ids;
  }
}

/**
 * Names and ticket keys of every project linked to a meeting, for the web
 * search guard. Undefined when any of them cannot be read or a read does not
 * return exactly the projects it asked for, which turns Search off.
 */
export async function readMeetingSearchProjects(
  db: Db,
  meeting: { id: string; ws_id: string }
): Promise<Array<{ name: string; ticketKey: string | null }> | undefined> {
  const ids = await readLinkedProjectIds(db, meeting);
  if (!ids) return undefined;
  const found: Array<{ name: string; ticketKey: string | null }> = [];
  for (let start = 0; start < ids.length; start += PROJECT_CHUNK) {
    const chunk = ids.slice(start, start + PROJECT_CHUNK);
    const projects = await db
      .from('task_projects')
      .select('id, name, ticket_key')
      .eq('ws_id', meeting.ws_id)
      .in('id', chunk);
    if (projects.error || !Array.isArray(projects.data)) return undefined;
    const rows = projects.data as Array<{
      id: string;
      name: string;
      ticket_key: string | null;
    }>;
    if (!exactRows(chunk, rows)) return undefined;
    for (const project of rows)
      found.push({ name: project.name, ticketKey: project.ticket_key });
  }
  return found;
}

/**
 * The names of the meeting's and the requester's workspaces, for the web
 * search guard. Undefined when the read fails or does not return exactly the
 * workspaces it asked for, which turns Search off.
 */
export async function readSearchWorkspaceNames(
  db: Db,
  workspaceIds: string[]
): Promise<string[] | undefined> {
  const ids = [...new Set(workspaceIds)];
  const result = await db.from('workspaces').select('id, name').in('id', ids);
  if (result.error || !Array.isArray(result.data)) return undefined;
  const rows = result.data as Array<{ id: string; name: string | null }>;
  if (!exactRows(ids, rows)) return undefined;
  return rows.flatMap(({ name }) => (name ? [name] : []));
}
