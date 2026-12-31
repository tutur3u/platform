import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  canEditTaskBoardAccess,
  type TaskBoardAccess,
} from '@tuturuuu/tasks-api/server/board-access';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { SessionAuthContext } from '@/lib/api-auth';
import {
  readWithinBoardBudget,
  withBoardReadBudget,
} from '@/lib/tasks/board-read-budget';
import { requireBoardAccess } from './lists/access';

const paramsSchema = z.object({
  wsId: z.string().min(1),
  boardId: z.guid(),
});

// Board columns selected for the board detail view. Optional columns are added
// incrementally so a stale production schema cache cannot take the board page
// down while a rollout is settling.
const BOARD_BASE_COLUMNS = [
  'id',
  'ws_id',
  'name',
  'icon',
  'ticket_prefix',
  'created_at',
  'archived_at',
  'deleted_at',
] as const;

const BOARD_OPTIONAL_COLUMN_DEFAULTS = {
  default_list_id: null,
  default_done_list_id: null,
  default_closed_list_id: null,
  estimation_type: null,
  extended_estimation: false,
  allow_zero_estimates: true,
  count_unestimated_issues: false,
} as const;

type BoardOptionalColumn = keyof typeof BOARD_OPTIONAL_COLUMN_DEFAULTS;

const BOARD_OPTIONAL_COLUMNS = Object.keys(
  BOARD_OPTIONAL_COLUMN_DEFAULTS
) as BoardOptionalColumn[];

const BOARD_TASK_LISTS_SELECT =
  'task_lists(id, board_id, name, status, color, position, archived, deleted, created_at, creator_id)';

type BoardQueryError = {
  code?: string;
  details?: string;
  hint?: string;
  message?: string;
};

type BoardTaskListRow = {
  board_id: string | null;
  color: string | null;
  created_at: string | null;
  creator_id: string | null;
  deleted: boolean | null;
  archived: boolean | null;
  id: string;
  name: string | null;
  position: number | null;
  status: string | null;
};

type BoardDetailRow = {
  allow_zero_estimates?: boolean | null;
  archived_at: string | null;
  count_unestimated_issues?: boolean | null;
  created_at: string | null;
  default_closed_list_id?: string | null;
  default_done_list_id?: string | null;
  default_list_id?: string | null;
  deleted_at: string | null;
  estimation_type?: string | null;
  extended_estimation?: boolean | null;
  icon: string | null;
  id: string;
  name: string | null;
  task_lists?: BoardTaskListRow[] | null;
  ticket_prefix: string | null;
  ws_id: string;
};

type NormalizedBoardDetailRow = BoardDetailRow &
  Required<Pick<BoardDetailRow, BoardOptionalColumn>>;

type BoardQueryResult = {
  data: NormalizedBoardDetailRow | null;
  error: BoardQueryError | null;
};

// The guest share count only labels the board as shared, so it gets a short
// deadline of its own and never holds the authorized board past it.
const GUEST_SHARE_COUNT_BUDGET_MS = 2_000;

export async function readTaskBoardGuestShareStatus(
  boardId: string,
  sbAdmin: TypedSupabaseClient,
  signal?: AbortSignal
) {
  const query = sbAdmin
    .from('task_board_shares')
    .select('id', { count: 'exact', head: true })
    .eq('board_id', boardId);
  const { count, error } = await (signal ? query.abortSignal(signal) : query);

  if (error) {
    console.warn('Failed to load task board guest share count', {
      boardId,
      error,
    });
    return false;
  }

  return (count ?? 0) > 0;
}

/**
 * The share status, or undefined when it does not settle within its deadline.
 * Unknown share metadata leaves the field absent and grants nothing.
 */
function readOptionalGuestShareStatus(
  boardId: string,
  sbAdmin: TypedSupabaseClient,
  requestSignal?: AbortSignal
) {
  return withBoardReadBudget(
    (signal) =>
      readWithinBoardBudget(signal, () =>
        readTaskBoardGuestShareStatus(boardId, sbAdmin, signal)
      ),
    requestSignal,
    GUEST_SHARE_COUNT_BUDGET_MS
  ).catch(() => undefined);
}

function buildBoardSelect(columns: Iterable<BoardOptionalColumn>) {
  return [...BOARD_BASE_COLUMNS, ...columns, BOARD_TASK_LISTS_SELECT].join(
    ', '
  );
}

function getMissingOptionalBoardColumn(error: BoardQueryError) {
  const errorText = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join('\n');

  if (error.code !== '42703' && error.code !== 'PGRST204') {
    return BOARD_OPTIONAL_COLUMNS.find((column) => errorText.includes(column));
  }

  return BOARD_OPTIONAL_COLUMNS.find((column) => errorText.includes(column));
}

async function loadBoardWithRolloutFallback({
  boardId,
  sbAdmin,
}: {
  boardId: string;
  sbAdmin: TypedSupabaseClient;
}): Promise<BoardQueryResult> {
  const selectedOptionalColumns = new Set(BOARD_OPTIONAL_COLUMNS);

  for (
    let attempt = 0;
    attempt <= BOARD_OPTIONAL_COLUMNS.length;
    attempt += 1
  ) {
    const result = await sbAdmin
      .from('workspace_boards')
      .select(buildBoardSelect(selectedOptionalColumns))
      .eq('id', boardId)
      .maybeSingle();

    if (!result.error) {
      const data = result.data as BoardDetailRow | null;
      return {
        data: data
          ? {
              ...BOARD_OPTIONAL_COLUMN_DEFAULTS,
              ...data,
            }
          : null,
        error: null,
      };
    }

    const error = result.error as BoardQueryError;
    const missingColumn = getMissingOptionalBoardColumn(error);
    if (!missingColumn || !selectedOptionalColumns.delete(missingColumn)) {
      return {
        data: null,
        error,
      };
    }
  }

  return {
    data: null,
    error: { message: 'Failed to load task board' },
  };
}

/**
 * Decides only which board actions show; every route checks again. A member's
 * `edit` access already stands for `manage_projects`, so only the others need
 * the creator lookup.
 */
async function readCanManageLifecycle(
  boardId: string,
  sbAdmin: TypedSupabaseClient,
  userId: string,
  access: TaskBoardAccess
) {
  if (access.mode !== 'member') return false;
  if (canEditTaskBoardAccess(access)) return true;
  try {
    const { data } = await sbAdmin
      .from('workspace_boards')
      .select('creator_id')
      .eq('id', boardId)
      .maybeSingle();
    return data?.creator_id === userId;
  } catch {
    return false;
  }
}

/**
 * The board detail payload (board columns plus its ordered task lists) for an
 * already-authenticated actor. The GET route and the board page model share it
 * so a server render reads the board in-process instead of over HTTP.
 */
export async function readTaskBoardDetail(
  params: unknown,
  auth: SessionAuthContext,
  {
    includeGuestShareCount = true,
    readFetch,
    requestSignal,
  }: {
    includeGuestShareCount?: boolean;
    readFetch?: typeof globalThis.fetch;
    requestSignal?: AbortSignal;
  } = {}
): Promise<NextResponse> {
  try {
    const parsedParams = paramsSchema.parse(params);
    const access = await requireBoardAccess(null, parsedParams, auth, {
      ...(readFetch && { readFetch }),
    });
    if ('error' in access) return access.error;

    const { boardId, sbAdmin } = access;

    const guestAccess =
      access.access.mode === 'guest'
        ? Promise.resolve(true)
        : includeGuestShareCount
          ? readOptionalGuestShareStatus(boardId, sbAdmin, requestSignal)
          : undefined;
    const [{ data: board, error }, hasGuestAccess] = await Promise.all([
      loadBoardWithRolloutFallback({ boardId, sbAdmin }),
      guestAccess,
    ]);

    if (error) {
      return NextResponse.json(
        { error: 'Failed to load task board' },
        { status: 500 }
      );
    }

    if (!board) {
      return NextResponse.json({ error: 'Board not found' }, { status: 404 });
    }

    const canManageLifecycle = await readCanManageLifecycle(
      boardId,
      sbAdmin,
      auth.user.id,
      access.access
    );

    const normalizedBoard = {
      ...board,
      default_list_id: board.default_list_id ?? null,
      default_done_list_id: board.default_done_list_id ?? null,
      default_closed_list_id: board.default_closed_list_id ?? null,
      access_type: access.access.mode,
      can_delete_permanently: canManageLifecycle && Boolean(board.deleted_at),
      can_manage_lifecycle: canManageLifecycle,
      guest_permission:
        access.access.mode === 'guest' ? access.access.permission : null,
      has_guest_access: hasGuestAccess,
      task_lists: (board.task_lists ?? []).sort((a, b) => {
        const positionDelta = (a.position ?? 0) - (b.position ?? 0);
        if (positionDelta !== 0) return positionDelta;
        return (
          new Date(a.created_at ?? 0).getTime() -
          new Date(b.created_at ?? 0).getTime()
        );
      }),
    };

    return NextResponse.json({ board: normalizedBoard });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid workspace or board ID' },
        { status: 400 }
      );
    }

    console.error('Error fetching task board:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
