import { expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tool-types';
import { executeDeleteBoard, executeDeleteTaskList } from './tasks';

function fixture(workspace = 'team') {
  const query = {
    count: 1,
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: {
        id: 'list',
        board_id: 'board',
        workspace_boards: { ws_id: workspace },
      },
      error: null,
    }),
    error: null,
  };
  const from = vi.fn(() => query);
  const ctx = {
    wsId: 'team',
    supabase: { from },
  } as unknown as MiraToolContext;
  return { ctx, query, from };
}

it('moves the board to trash in the current workspace without resetting its retention window', async () => {
  const { ctx, query, from } = fixture();
  const result = await executeDeleteBoard({ boardId: 'board' }, ctx);
  expect(query.delete).not.toHaveBeenCalled();
  expect(from).toHaveBeenCalledWith('workspace_boards');
  expect(query.update).toHaveBeenCalledExactlyOnceWith(
    { deleted_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) },
    { count: 'exact' }
  );
  expect(query.eq).toHaveBeenCalledWith('id', 'board');
  expect(query.eq).toHaveBeenCalledWith('ws_id', 'team');
  expect(query.is).toHaveBeenCalledWith('deleted_at', null);
  expect(result).toMatchObject({ success: true });
});

it('keeps a recoverable list on the verified board', async () => {
  const { ctx, query, from } = fixture();
  const result = await executeDeleteTaskList({ listId: 'list' }, ctx);
  expect(query.delete).not.toHaveBeenCalled();
  expect(from).toHaveBeenLastCalledWith('task_lists');
  expect(query.update).toHaveBeenCalledExactlyOnceWith(
    { deleted: true },
    { count: 'exact' }
  );
  expect(query.eq).toHaveBeenCalledWith('board_id', 'board');
  expect(query.eq).toHaveBeenLastCalledWith('id', 'list');
  expect(result).toMatchObject({ success: true });
});

it('refuses lists belonging to another workspace before writing', async () => {
  const { ctx, query } = fixture('other');
  expect(await executeDeleteTaskList({ listId: 'list' }, ctx)).toHaveProperty(
    'error'
  );
  expect(query.delete).not.toHaveBeenCalled();
  expect(query.update).not.toHaveBeenCalled();
});

it('does not claim success if no board matched the workspace', async () => {
  const { ctx, query } = fixture();
  query.count = 0;
  expect(await executeDeleteBoard({ boardId: 'board' }, ctx)).toHaveProperty(
    'error'
  );
});

it('reports a list moved to another board during the update', async () => {
  const { ctx, query } = fixture();
  query.count = 0;
  expect(await executeDeleteTaskList({ listId: 'list' }, ctx)).toHaveProperty(
    'error'
  );
});
