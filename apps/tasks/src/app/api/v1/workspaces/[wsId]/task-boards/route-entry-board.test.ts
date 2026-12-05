import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type BoardRow = {
  archived_at: string | null;
  deleted_at: string | null;
  id: string;
  name: string;
  ws_id: string;
};

const WS_ID = '00000000-0000-4000-8000-000000000123';
const OTHER_WS_ID = '00000000-0000-4000-8000-000000000456';

/**
 * `workspace_boards` with the constraints provisioning relies on: the primary
 * key with `ON CONFLICT (id) DO NOTHING`, the unique board name per workspace,
 * and inserts that commit after the request that issued them has moved on.
 */
function createBoardsTable() {
  const rows = new Map<string, BoardRow>();
  let commitDelay = Promise.resolve();
  const insert = async (row: Partial<BoardRow>, ignoreDuplicateId: boolean) => {
    await commitDelay;
    const id = row.id ?? crypto.randomUUID();
    if (rows.has(id)) {
      if (ignoreDuplicateId) return { data: [], error: null };
      return { data: null, error: { code: '23505' } };
    }
    const name = (row.name ?? '').trim().toLowerCase();
    const nameTaken = [...rows.values()].some(
      (board) =>
        board.ws_id === row.ws_id && board.name.trim().toLowerCase() === name
    );
    if (nameTaken) return { data: null, error: { code: '23505' } };
    const board: BoardRow = {
      archived_at: null,
      deleted_at: null,
      id,
      name: row.name ?? '',
      ws_id: row.ws_id ?? '',
    };
    rows.set(id, board);
    return { data: [board], error: null };
  };
  const client = {
    from: vi.fn(() => ({
      insert: (row: Partial<BoardRow>) => ({
        select: () => ({
          single: async () => {
            const result = await insert(row, false);
            return { data: result.data?.[0] ?? null, error: result.error };
          },
        }),
      }),
      upsert: (
        row: Partial<BoardRow>,
        options: { onConflict?: string; ignoreDuplicates?: boolean }
      ) => ({
        select: () =>
          insert(
            row,
            options.onConflict === 'id' && options.ignoreDuplicates === true
          ),
      }),
      select: () => {
        const filters: [keyof BoardRow, string][] = [];
        const query = {
          eq: (column: keyof BoardRow, value: string) => {
            filters.push([column, value]);
            return query;
          },
          maybeSingle: async () => ({
            data:
              [...rows.values()].find((board) =>
                filters.every(([column, value]) => board[column] === value)
              ) ?? null,
            error: null,
          }),
        };
        return query;
      },
    })),
  };
  return {
    client,
    rows,
    holdCommits(until: Promise<void>) {
      commitDelay = until;
    },
  };
}

const table = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@tuturuuu/auth/cli-session', () => ({
  CLI_APP_TARGET_APP: 'platform',
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => table.current,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      permission === 'manage_projects',
  }),
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  loadTaskBoardGuestSharesForWorkspace: vi.fn(),
  summarizeTaskBoardGuestShares: vi.fn(),
}));
vi.mock('@/lib/tasks/default-personal-task-board', () => ({
  ensureDefaultPersonalTaskBoard: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    <T>(
      handler: (
        request: NextRequest,
        context: { supabase: unknown; user: { id: string } },
        params: T
      ) => Promise<Response>
    ) =>
    async (request: NextRequest, context: { params: Promise<T> }) =>
      handler(
        request,
        { supabase: {}, user: { id: 'user-1' } },
        await context.params
      ),
}));

const { POST } = await import('./route');
const derivedId = async (seed: string) =>
  (await import('@/lib/tasks/entry-task-board')).entryTaskBoardId(seed);

function createEntryBoard(name: string, wsId = WS_ID) {
  return POST(
    new NextRequest(`http://localhost/api/v1/workspaces/${wsId}/task-boards`, {
      method: 'POST',
      body: JSON.stringify({ name, entry: true }),
    }),
    { params: Promise.resolve({ wsId }) }
  );
}

describe('entry board provisioning', () => {
  let boards: ReturnType<typeof createBoardsTable>;

  beforeEach(() => {
    boards = createBoardsTable();
    table.current = boards.client;
  });

  it('creates exactly one board for concurrent creates in different locales', async () => {
    let commit!: () => void;
    boards.holdCommits(new Promise((resolve) => (commit = resolve)));

    const english = createEntryBoard('Tasks');
    const vietnamese = createEntryBoard('Nhiệm vụ');
    commit();
    const responses = await Promise.all([english, vietnamese]);

    expect(boards.rows.size).toBe(1);
    const [winner] = [...boards.rows.values()];
    const bodies = await Promise.all(responses.map((res) => res.json()));
    expect(bodies.map((body) => body.board.id)).toEqual([
      winner!.id,
      winner!.id,
    ]);
    expect(bodies.map((body) => body.created).sort()).toEqual([false, true]);
    expect(responses.map((res) => res.status).sort()).toEqual([200, 201]);
  });

  it('reuses the board a timed-out create committed when the retry uses another locale', async () => {
    await createEntryBoard('Tasks');
    const retry = await createEntryBoard('Nhiệm vụ');

    expect(boards.rows.size).toBe(1);
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({
      board: { name: 'Tasks', ws_id: WS_ID },
      created: false,
    });
  });

  it('creates the next entry board once the earlier one is archived', async () => {
    await createEntryBoard('Tasks');
    const [first] = [...boards.rows.values()];
    first!.archived_at = '2026-12-01T00:00:00.000Z';
    first!.name = 'Tasks (archived)';

    const [english, vietnamese] = await Promise.all([
      createEntryBoard('Tasks'),
      createEntryBoard('Nhiệm vụ'),
    ]);
    const ids = (await Promise.all([english.json(), vietnamese.json()])).map(
      (body) => body.board.id
    );

    expect(boards.rows.size).toBe(2);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toBe(await derivedId(first!.id));
  });

  it('never returns a board from another workspace that holds the derived id', async () => {
    const heldId = await derivedId(WS_ID);
    boards.rows.set(heldId, {
      archived_at: null,
      deleted_at: null,
      id: heldId,
      name: 'Elsewhere',
      ws_id: OTHER_WS_ID,
    });

    const response = await createEntryBoard('Tasks');
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.board.ws_id).toBe(WS_ID);
    expect(body.board.id).not.toBe(heldId);
  });
});
