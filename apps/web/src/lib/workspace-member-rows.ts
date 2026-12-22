import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';

/** The API returns at most this many rows per request (`max_rows`). */
const PAGE_SIZE = 1000;
/** 100 ids keep an `in` filter (about 3.9 KB) under common 8 KB URL limits. */
const CHUNK_SIZE = 100;
const PARALLEL_CHUNKS = 5;
/** Sorts before every user id. Email invitations have no id and never match. */
const BEFORE_FIRST_ID = '00000000-0000-0000-0000-000000000000';

type MemberRow = Omit<
  Database['public']['Views']['workspace_members_and_invites']['Row'],
  'ws_id'
>;

type RowsResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/**
 * Reads every row in key order. Each page starts after the last key seen, not
 * at an offset, so someone who leaves during the read cannot push another
 * member off the list.
 */
async function readAllByKey<T>(
  firstKey: string,
  keyOf: (row: T) => string | null,
  loadPage: (afterKey: string) => RowsResult<T>
): Promise<T[]> {
  const rows: T[] = [];
  let afterKey = firstKey;

  for (;;) {
    const { data, error } = await loadPage(afterKey);
    if (error) throw error;

    const page = data ?? [];
    rows.push(...page);

    const last = page.at(-1);
    const lastKey = last ? keyOf(last) : null;
    if (page.length < PAGE_SIZE || !lastKey) return rows;
    afterKey = lastKey;
  }
}

/** Joined first, then newest first. */
function compareMembers(a: MemberRow, b: MemberRow) {
  return (
    Number(a.pending) - Number(b.pending) ||
    compareText(b.created_at, a.created_at) ||
    compareText(a.id, b.id)
  );
}

function compareText(a: string | null, b: string | null) {
  const left = a ?? '';
  const right = b ?? '';
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Every member and invitation of the workspace, however many there are. */
export async function readWorkspaceMemberRows({
  status,
  supabase,
  wsId,
}: {
  status?: string | null;
  supabase: TypedSupabaseClient;
  wsId: string;
}): Promise<MemberRow[]> {
  const memberRows = () => {
    const query = supabase
      .from('workspace_members_and_invites')
      .select(
        'id, handle, email, display_name, avatar_url, pending, created_at, type'
      )
      .eq('ws_id', wsId);
    return status && status !== 'all'
      ? query.eq('pending', status === 'invited')
      : query;
  };

  const people = await readAllByKey<MemberRow>(
    BEFORE_FIRST_ID,
    (row) => row.id,
    (afterId) =>
      memberRows().gt('id', afterId).order('id').order('email').limit(PAGE_SIZE)
  );
  if (status === 'joined') return people.sort(compareMembers);

  const emailInvitations = await readAllByKey<MemberRow>(
    '',
    (row) => row.email,
    (afterEmail) =>
      memberRows()
        .is('id', null)
        .gt('email', afterEmail)
        .order('email')
        .limit(PAGE_SIZE)
  );
  return [...people, ...emailInvitations].sort(compareMembers);
}

/** Reads the pages of one ranged query. The query needs a unique order. */
export async function readAllPages<T>(
  loadPage: (from: number, to: number) => RowsResult<T>
): Promise<T[]> {
  const rows: T[] = [];

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await loadPage(from, from + PAGE_SIZE - 1);
    if (error) throw error;

    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** Reads the rows that match a long list of values, 100 values at a time. */
export async function readAllMatching<T>(
  values: string[],
  loadPage: (chunk: string[], from: number, to: number) => RowsResult<T>
): Promise<T[]> {
  const chunks: string[][] = [];
  for (let start = 0; start < values.length; start += CHUNK_SIZE) {
    chunks.push(values.slice(start, start + CHUNK_SIZE));
  }

  const rows: T[] = [];
  for (let start = 0; start < chunks.length; start += PARALLEL_CHUNKS) {
    const results = await Promise.all(
      chunks
        .slice(start, start + PARALLEL_CHUNKS)
        .map((chunk) =>
          readAllPages<T>((from, to) => loadPage(chunk, from, to))
        )
    );
    rows.push(...results.flat());
  }
  return rows;
}
