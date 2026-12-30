import { describe, expect, it, vi } from 'vitest';
import { createMeetWorkspaceTools } from '../../meetings/workspace-tools';
import { executeMiraTool } from '../mira-tool-dispatcher';
import type { MiraToolContext } from '../mira-tool-types';

const WS_ID = '00000000-0000-4000-8000-000000000002';
const BOARD_ID = '00000000-0000-4000-8000-000000000003';

type Board = { id: string; ws_id: string; deleted_at: string | null };

/** Applies the filters to `boards`, so a missing filter changes the result. */
function setup(boards: Board[], error: { message: string } | null = null) {
  const remove = vi.fn();
  const from = vi.fn((table: string) => {
    expect(table).toBe('workspace_boards');
    let rows = boards;
    let values: Partial<Board> | null = null;
    const builder = {
      delete: () => {
        remove();
        return builder;
      },
      eq: (column: keyof Board, value: string) => {
        rows = rows.filter((row) => row[column] === value);
        return builder;
      },
      is: (column: keyof Board, value: null) => {
        rows = rows.filter((row) => row[column] === value);
        return builder;
      },
      order: () => builder,
      select: () => builder,
      update: (next: Partial<Board>) => {
        values = next;
        return builder;
      },
      then: (resolve: (result: unknown) => void) => {
        if (error) return resolve({ count: null, data: null, error });
        for (const row of rows) Object.assign(row, values);
        resolve({
          count: rows.length,
          data: rows.map((row) => ({ id: row.id })),
          error: null,
        });
      },
    };
    return builder;
  });
  const ctx = {
    supabase: { from },
    userId: 'user-1',
    wsId: WS_ID,
  } as unknown as MiraToolContext;
  return { ctx, remove };
}

const board = (overrides: Partial<Board> = {}): Board => ({
  deleted_at: null,
  id: BOARD_ID,
  ws_id: WS_ID,
  ...overrides,
});

const inChat = (ctx: MiraToolContext) =>
  executeMiraTool('delete_board', { boardId: BOARD_ID }, ctx);

const inMeeting = (ctx: MiraToolContext) => {
  const execute = createMeetWorkspaceTools(ctx, () => false).delete_board
    ?.execute as (args: Record<string, unknown>) => Promise<unknown>;
  return execute({ boardId: BOARD_ID });
};

describe.each([
  ['chat', inChat],
  ['a meeting', inMeeting],
])('delete_board in %s', (_place, run) => {
  it('moves the board to the trash and keeps it', async () => {
    const boards = [board(), board({ id: 'another-board' })];
    const { ctx, remove } = setup(boards);

    expect(await run(ctx)).toEqual({
      message: `Board ${BOARD_ID} moved to trash`,
      success: true,
    });
    expect(boards[0]?.deleted_at).toEqual(expect.any(String));
    expect(boards[1]?.deleted_at).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });

  it.each([
    ['in the trash', board({ deleted_at: '2026-12-01T00:00:00.000Z' })],
    ['in another workspace', board({ ws_id: 'another-workspace' })],
  ])('reports a board that is %s and leaves it alone', async (_state, row) => {
    const before = { ...row };
    const { ctx, remove } = setup([row]);

    expect(await run(ctx)).toEqual({
      error: 'Board not found or already in trash',
    });
    expect(row).toEqual(before);
    expect(remove).not.toHaveBeenCalled();
  });

  it('reports a failed write', async () => {
    const { ctx } = setup([board()], { message: 'write failed' });

    expect(await run(ctx)).toEqual({ error: 'write failed' });
  });
});

it('offers no board removal in a meeting without the permission', () => {
  const { ctx } = setup([]);
  const tools = createMeetWorkspaceTools(
    ctx,
    (permission) => permission === 'manage_projects'
  );

  expect(tools.delete_board).toBeUndefined();
});

it('leaves boards in the trash out of the list', async () => {
  const { ctx } = setup([
    board(),
    board({ deleted_at: '2026-12-01T00:00:00.000Z', id: 'trashed' }),
  ]);

  expect(await executeMiraTool('list_boards', {}, ctx)).toEqual({
    boards: [{ id: BOARD_ID }],
    count: 1,
  });
});
