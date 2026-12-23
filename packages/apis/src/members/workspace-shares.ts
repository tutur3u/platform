import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { getConfirmedAuthEmail } from '@tuturuuu/supabase/next/user';
import { NextResponse } from 'next/server';

const BATCH_SIZE = 100;

/** Every table that shares something of a workspace with one person. */
const SHARE_TABLES = [
  {
    table: 'task_board_shares',
    source: 'workspace_boards!inner(ws_id)',
    workspaceColumn: 'workspace_boards.ws_id',
  },
  {
    table: 'task_shares',
    source: 'tasks!inner(task_lists!inner(workspace_boards!inner(ws_id)))',
    workspaceColumn: 'tasks.task_lists.workspace_boards.ws_id',
  },
  {
    table: 'task_plan_shares',
    source: 'task_plans!inner(task_plan_workspaces!inner(ws_id))',
    workspaceColumn: 'task_plans.task_plan_workspaces.ws_id',
  },
] as const;

type ShareTable = (typeof SHARE_TABLES)[number];
type ShareRow = { id: string; shared_with_email: string | null };
type Recipient = { userId: string } | { email: string };

interface ShareQuery extends PromiseLike<{
  data: ShareRow[] | null;
  error: unknown;
}> {
  eq(column: string, value: string): ShareQuery;
  gt(column: string, value: string): ShareQuery;
  ilike(column: string, pattern: string): ShareQuery;
  in(column: string, values: string[]): ShareQuery;
  limit(count: number): ShareQuery;
  order(column: string): ShareQuery;
}

/** The query calls used here, for three tables chosen at run time. */
interface ShareClient {
  from(table: ShareTable['table']): {
    delete(): ShareQuery;
    select(columns: string): ShareQuery;
  };
}

async function loadConfirmedAuthEmail(
  sbAdmin: TypedSupabaseClient,
  userId: string
): Promise<string | null> {
  const { data, error } = await sbAdmin.auth.admin.getUserById(userId);
  // An id without an account holds no email shares.
  if (error?.code === 'user_not_found') return null;
  if (error) throw error;
  return data.user ? getConfirmedAuthEmail(data.user) : null;
}

async function isWorkspaceCreator(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<boolean> {
  const { data, error } = await sbAdmin
    .from('workspaces')
    .select('creator_id')
    .eq('id', wsId)
    .maybeSingle();
  if (error) throw error;
  return data?.creator_id?.toLowerCase() === userId.toLowerCase();
}

async function endShares(
  client: ShareClient,
  { source, table, workspaceColumn }: ShareTable,
  wsId: string,
  recipient: Recipient
): Promise<number> {
  let ended = 0;
  let after: string | null = null;

  for (;;) {
    let query = client
      .from(table)
      .select(`id, shared_with_email, ${source}`)
      .eq(workspaceColumn, wsId);
    query =
      'userId' in recipient
        ? query.eq('shared_with_user_id', recipient.userId)
        : query.ilike(
            'shared_with_email',
            recipient.email.replace(/[\\%_]/g, '\\$&')
          );
    if (after) query = query.gt('id', after);

    const { data, error } = await query.order('id').limit(BATCH_SIZE);
    if (error) throw error;
    const rows = data ?? [];

    // The pattern match only narrows the rows; the address has to be equal.
    const ids = rows
      .filter(
        (row) =>
          'userId' in recipient ||
          row.shared_with_email?.trim().toLowerCase() === recipient.email
      )
      .map((row) => row.id);
    if (ids.length > 0) {
      const removed = await client.from(table).delete().in('id', ids);
      if (removed.error) throw removed.error;
      ended += ids.length;
    }

    const last = rows.at(-1);
    if (!last || rows.length < BATCH_SIZE) return ended;
    after = last.id;
  }
}

/**
 * Ends every share a person holds in a workspace, on its boards, its tasks and
 * the task plans that include it. A share counts when it names `userId`, the
 * confirmed Auth email of that account, or `userEmail` from the request.
 * Shares the person gave to others, workspace-wide shares and public links
 * stay, and a share given again later works as usual.
 *
 * Call it before the membership is removed: when it throws, the person is
 * still a member and the request can be repeated. The workspace creator cannot
 * be removed, so their shares stay. Returns how many shares ended.
 */
export async function endWorkspaceShares({
  sbAdmin,
  userEmail,
  userId,
  wsId,
}: {
  sbAdmin: TypedSupabaseClient;
  userEmail: string | null;
  userId: string | null;
  wsId: string;
}): Promise<number> {
  const emails = new Set<string>();
  const namedEmail = userEmail?.trim().toLowerCase();
  if (namedEmail) emails.add(namedEmail);

  if (userId) {
    if (await isWorkspaceCreator(sbAdmin, wsId, userId)) return 0;
    const authEmail = await loadConfirmedAuthEmail(sbAdmin, userId);
    if (authEmail) emails.add(authEmail);
  }

  const recipients: Recipient[] = [
    ...(userId ? [{ userId }] : []),
    ...[...emails].map((email) => ({ email })),
  ];
  const client = sbAdmin as unknown as ShareClient;
  let ended = 0;
  // One at a time: a row can name both the account and its email.
  for (const table of SHARE_TABLES) {
    for (const recipient of recipients) {
      ended += await endShares(client, table, wsId, recipient);
    }
  }
  return ended;
}

/**
 * Adds to a failed or refused removal that the person's shares have already
 * ended. Returns the response unchanged when none did.
 */
export async function withEndedShares(
  response: NextResponse,
  endedShares: number
): Promise<NextResponse> {
  if (endedShares === 0) return response;
  const body = (await response.json()) as { error?: string; message?: string };
  const reason = body.message ?? body.error ?? 'Error removing member';
  return NextResponse.json(
    {
      ...body,
      message: `${reason}. Their shares in this workspace have already ended.`,
      shares_ended: true,
    },
    { status: response.status }
  );
}
