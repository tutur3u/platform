import { MAX_TASK_NAME_LENGTH } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreateTaskSchema } from './create-task-schema';
import {
  mocks,
  PERSONAL_LIST_ID,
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
    ['an absent estimate', {}, undefined],
  ])('accepts %s', async (_case, estimate, parsed) => {
    const body = { name: 'Task', ...estimate };

    expect(
      CreateTaskSchema.parse({ listId: PERSONAL_LIST_ID, ...body })
        .estimation_points
    ).toBe(parsed);

    const response = await create(body);

    expect(response.status).not.toBe(400);
    expect(mocks.adminClient.from).toHaveBeenCalledWith('task_lists');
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
