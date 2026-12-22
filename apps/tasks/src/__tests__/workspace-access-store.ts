import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type StoredWorkspace = {
  id: string;
  personal: boolean;
  creator_id: string | null;
};

export type StoredMember = {
  ws_id: string;
  user_id: string;
  type?: 'MEMBER' | 'GUEST';
};

export type StoredBoardShare = {
  board_id: string;
  permission: 'view' | 'edit';
  shared_with_user_id?: string;
  shared_with_email?: string;
  /** The board's own column, which the read reaches through its join. */
  board_deleted_at?: string;
};

export type StoredBoard = { id: string; name: string; ws_id: string };

export type StoredAuthUser = {
  id: string;
  email?: string;
  email_confirmed_at?: string;
};

export interface WorkspaceAccessStore {
  workspaces: ReadonlyArray<StoredWorkspace>;
  members: ReadonlyArray<StoredMember>;
  shares?: ReadonlyArray<StoredBoardShare>;
  /** Auth accounts; an id that is not listed has no email. */
  authUsers?: ReadonlyArray<StoredAuthUser>;
  /** A table, or the Auth lookup, whose reads fail. */
  failOn?: 'workspaces' | 'workspace_members' | 'task_board_shares' | 'auth';
}

type Row = Record<string, unknown>;
type Result = { data: unknown; error: unknown };

/** Awaiting the query reads every matching row, as in PostgREST. */
interface Query extends Promise<Result> {
  select(selection: string): Query;
  eq(column: string, value: unknown): Query;
  is(column: string, value: null): Query;
  in(column: string, values: unknown[]): Query;
  maybeSingle(): Promise<Result>;
}

// uuid columns compare without regard to case in Postgres.
const sameValue = (stored: unknown, wanted: unknown) =>
  typeof stored === 'string' && typeof wanted === 'string'
    ? stored.toLowerCase() === wanted.toLowerCase()
    : stored === wanted;

/**
 * A stand-in for the admin client's reads of `workspaces`,
 * `workspace_members` and `task_board_shares`, and of Auth accounts. It
 * applies every filter, projects the selected columns, and answers
 * `maybeSingle` the way PostgREST does: null for no row, an error for more
 * than one. `boards` are the boards the shares belong to.
 */
export function createWorkspaceAccessClient(
  store: WorkspaceAccessStore,
  boards: ReadonlyMap<string, StoredBoard> = new Map()
) {
  const tables: Record<string, ReadonlyArray<Row>> = {
    workspaces: store.workspaces,
    workspace_members: store.members,
    task_board_shares: (store.shares ?? []).map(
      ({ board_deleted_at = null, ...share }, index) => ({
        id: `share-${index}`,
        ...share,
        workspace_boards: boards.get(share.board_id),
        'workspace_boards.deleted_at': board_deleted_at,
        'workspace_boards.ws_id': boards.get(share.board_id)?.ws_id,
      })
    ),
    workspace_boards: [...boards.values()],
  };
  const lookupFailed = { code: 'XX000', message: 'lookup failed' };

  const client = {
    from(table: string) {
      const rows = tables[table];
      if (!rows) throw new Error(`Unexpected table: ${table}`);
      let columns: string[] = [];
      const filters: Array<(row: Row) => boolean> = [];
      const matching = () =>
        rows.filter((row) => filters.every((matches) => matches(row)));
      // Runs after the filters chained in the same expression are set.
      const allRows: Promise<Result> = Promise.resolve().then(() =>
        store.failOn === table
          ? { data: null, error: lookupFailed }
          : { data: matching(), error: null }
      );
      const builder: Query = Object.assign(allRows, {
        select(selection: string) {
          columns = selection.split(',').map((column) => column.trim());
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => sameValue(row[column], value));
          return builder;
        },
        is(column: string, value: null) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        in(column: string, values: unknown[]) {
          filters.push((row) =>
            values.some((value) => sameValue(row[column], value))
          );
          return builder;
        },
        maybeSingle() {
          if (store.failOn === table) {
            return Promise.resolve({ data: null, error: lookupFailed });
          }
          const matches = matching();
          if (matches.length > 1) {
            return Promise.resolve({
              data: null,
              error: { code: 'PGRST116', message: 'multiple rows returned' },
            });
          }
          const [match] = matches;
          return Promise.resolve({
            data: match
              ? Object.fromEntries(
                  columns.map((column) => [column, match[column]])
                )
              : null,
            error: null,
          });
        },
      });
      return builder;
    },
    auth: {
      admin: {
        getUserById: async (id: string) =>
          store.failOn === 'auth'
            ? { data: { user: null }, error: lookupFailed }
            : {
                data: {
                  user: store.authUsers?.find((user) => user.id === id) ?? {
                    id,
                  },
                },
                error: null,
              },
      },
    },
  };

  return client as unknown as TypedSupabaseClient;
}

export type StoredTaskList = {
  id: string;
  name: string;
  status: string;
  archived?: boolean;
  board: StoredBoard;
};

/**
 * The same client, which also answers `task_lists` reads: by id with the list
 * and its board, as rows for `in` and one row or null for `eq`, and by
 * `board_id` with the lists of that board. Reads of `workspace_boards`, and of
 * the board a share belongs to, answer from the same lists.
 */
export function createTaskListAccessClient(
  store: WorkspaceAccessStore,
  lists: ReadonlyArray<StoredTaskList>,
  listsError: { message: string } | null = null
) {
  const boards = new Map(lists.map(({ board }) => [board.id, board]));
  const access = createWorkspaceAccessClient(store, boards) as unknown as {
    from(table: string): unknown;
  };

  const client = {
    ...access,
    from(table: string) {
      if (table !== 'task_lists') return access.from(table);
      return {
        select: () => ({
          in: async (_column: string, ids: string[]) => ({
            data: listsError
              ? null
              : lists.filter((list) => ids.includes(list.id)),
            error: listsError,
          }),
          eq: (_column: string, id: string) => ({
            eq: () => ({
              order: async () => ({
                data: listsError
                  ? null
                  : lists.filter((list) => list.board.id === id),
                error: listsError,
              }),
            }),
            maybeSingle: async () => ({
              data: listsError
                ? null
                : (lists.find((list) => list.id === id) ?? null),
              error: listsError,
            }),
          }),
        }),
      };
    },
  };

  return client as unknown as TypedSupabaseClient;
}
