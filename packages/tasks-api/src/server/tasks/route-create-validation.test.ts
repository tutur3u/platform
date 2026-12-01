import { MAX_TASK_NAME_LENGTH } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  mocks,
  PERSONAL_BOARD_ID,
  PERSONAL_LIST_ID,
  PERSONAL_WS_ID,
  queueResult,
  resetTaskRouteFixtures,
  USER_ID,
} from './task-route.test-fixture';

async function create(body: Record<string, unknown>) {
  const { handleTaskRoutePOST } = await import('./route.js');
  return handleTaskRoutePOST(
    new NextRequest('http://localhost/api/v1/workspaces/ws-1/tasks', {
      body: JSON.stringify({ listId: PERSONAL_LIST_ID, ...body }),
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) },
    {
      supabase: mocks.memberClient as never,
      user: { email: 'member@example.com', id: USER_ID } as never,
    }
  );
}

describe('workspace task creation validation', () => {
  beforeEach(() => {
    resetTaskRouteFixtures();
  });

  it.each([
    ['a blank title', { name: '   \n\t ' }],
    ['an over-long title', { name: 'x'.repeat(MAX_TASK_NAME_LENGTH + 1) }],
    ['an unknown priority', { name: 'Task', priority: 'urgent' }],
    ['a fractional estimate', { name: 'Task', estimation_points: 2.5 }],
    [
      'an estimate above the board scale',
      { name: 'Task', estimation_points: 9 },
    ],
    ['a negative estimate', { name: 'Task', estimation_points: -1 }],
    ['an impossible start date', { name: 'Task', start_date: '2026-02-30' }],
    ['an unparseable end date', { name: 'Task', end_date: 'next friday' }],
    [
      'a year-zero start date',
      { name: 'Task', start_date: '0000-01-01T00:00:00Z' },
    ],
  ])('rejects %s with 400 before touching any table', async (_case, body) => {
    const response = await create(body);

    expect(response.status).toBe(400);
    expect(mocks.adminClient.from).not.toHaveBeenCalled();
  });

  it('accepts the longest title and an estimate at the top of the scale', async () => {
    const response = await create({
      name: 'x'.repeat(MAX_TASK_NAME_LENGTH),
      estimation_points: 8,
    });

    expect(response.status).not.toBe(400);
    expect(mocks.adminClient.from).toHaveBeenCalledWith('task_lists');
  });

  it.each([
    ['an estimate of 0', { estimation_points: 0 }, 0],
    ['a null estimate', { estimation_points: null }, null],
    ['an absent estimate', {}, null],
  ])('creates a task with %s', async (_case, estimate, storedEstimate) => {
    queueResult(mocks.adminQueues, 'task_lists', {
      data: {
        board_id: PERSONAL_BOARD_ID,
        deleted: false,
        id: PERSONAL_LIST_ID,
        status: 'active',
        workspace_boards: { ws_id: PERSONAL_WS_ID },
      },
      error: null,
    });
    queueResult(mocks.adminQueues, 'tasks', { data: null, error: null });
    queueResult(mocks.adminQueues, 'tasks', {
      data: {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        list_id: PERSONAL_LIST_ID,
        estimation_points: storedEstimate,
        name: 'Task',
      },
      error: null,
    });

    const response = await create({ name: 'Task', ...estimate });

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      task: { estimation_points: storedEstimate },
    });
    const taskWrites = mocks.adminQueries
      .filter((query) => query.table === 'tasks')
      .flatMap((query) => query.calls)
      .filter(([method]) => method === 'insert');
    expect(taskWrites).toEqual([
      [
        'insert',
        [
          expect.objectContaining({
            estimation_points: storedEstimate,
            list_id: PERSONAL_LIST_ID,
          }),
        ],
      ],
    ]);
  });

  it.each([
    '2026-12-01',
    '2026-12-01T10:00:00',
    '2026-12-01T03:00:00.000Z',
    '2026-12-01T03:00:00+00:00',
  ])('accepts the client date %s', async (value) => {
    const response = await create({
      name: 'Task',
      start_date: value,
      end_date: value,
    });

    expect(response.status).not.toBe(400);
    expect(mocks.adminClient.from).toHaveBeenCalledWith('task_lists');
  });
});
