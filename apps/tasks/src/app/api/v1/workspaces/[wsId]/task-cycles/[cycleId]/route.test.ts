import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  rows: [] as unknown[],
  // Before the sprint migration lands, filtering on board_id fails.
  boardIdMissing: false,
  permitted: true,
  member: true,
}));

// A PostgREST-like builder that records its filters and resolves to `rows`.
function builder() {
  const query: Record<string, unknown> = {};
  let usesBoardId = false;
  for (const method of ['update', 'delete', 'eq', 'is', 'select']) {
    query[method] = (...args: unknown[]) => {
      state.calls.push([method, ...args]);
      if (method === 'is' && args[0] === 'board_id') usesBoardId = true;
      return query;
    };
  }
  const missing = () => state.boardIdMissing && usesBoardId;
  const error = { code: '42703', message: 'column board_id does not exist' };
  query.maybeSingle = async () =>
    missing()
      ? { data: null, error }
      : { data: state.rows[0] ?? null, error: null };
  query.then = (resolve: (value: unknown) => unknown) =>
    resolve(
      missing() ? { data: null, error } : { data: state.rows, error: null }
    );
  return query;
}

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    supabase: {
      from: (table: string) => {
        throw new Error(`Session client must not read ${table}`);
      },
    },
    user: { id: 'member-1' },
    authError: null,
  }),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: () => builder() }),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (id: string) =>
      state.permitted && id === 'manage_projects',
  }),
  verifyWorkspaceMembershipType: async () => ({ ok: state.member }),
}));

import { DELETE, PUT } from './route';

const params = Promise.resolve({ wsId: 'ws-1', cycleId: 'sprint-1' });
const putRequest = () =>
  new NextRequest('http://localhost/api', {
    method: 'PUT',
    body: JSON.stringify({ name: 'Sprint 1', status: 'completed' }),
  });

describe('legacy task cycle routes', () => {
  beforeEach(() => {
    state.calls = [];
    state.rows = [];
    state.boardIdMissing = false;
    state.permitted = true;
    state.member = true;
  });

  it('cannot complete a board sprint, which only the sprint routes may end', async () => {
    const response = await PUT(putRequest(), { params });
    expect(response.status).toBe(404);
    expect(state.calls).toContainEqual(['is', 'board_id', null]);
  });

  it('cannot delete a board sprint', async () => {
    const response = await DELETE(new NextRequest('http://localhost/api'), {
      params,
    });
    expect(response.status).toBe(404);
    expect(state.calls).toContainEqual(['is', 'board_id', null]);
  });

  it('takes manage_projects to update or delete a cycle', async () => {
    state.permitted = false;
    state.rows = [{ id: 'cycle-1', name: 'Cycle', task_cycle_tasks: [] }];

    expect((await PUT(putRequest(), { params })).status).toBe(403);
    expect(
      (await DELETE(new NextRequest('http://localhost/api'), { params })).status
    ).toBe(403);
    expect(state.calls).toEqual([]);
  });

  it('refuses someone outside the workspace before touching the cycle', async () => {
    state.member = false;
    state.rows = [{ id: 'cycle-1', name: 'Cycle', task_cycle_tasks: [] }];

    expect((await PUT(putRequest(), { params })).status).toBe(403);
    expect(
      (await DELETE(new NextRequest('http://localhost/api'), { params })).status
    ).toBe(403);
    expect(state.calls).toEqual([]);
  });

  it("answers another workspace's cycle like a missing one", async () => {
    for (const run of [
      () => PUT(putRequest(), { params }),
      () => DELETE(new NextRequest('http://localhost/api'), { params }),
    ]) {
      state.calls = [];
      const response = await run();

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({
        error: 'Cycle not found',
      });
      expect(state.calls).toContainEqual(['eq', 'ws_id', 'ws-1']);
      expect(state.calls).toContainEqual(['eq', 'id', 'sprint-1']);
    }
  });

  it('still updates and deletes workspace cycles', async () => {
    state.rows = [{ id: 'cycle-1', name: 'Cycle', task_cycle_tasks: [] }];
    expect((await PUT(putRequest(), { params })).status).toBe(200);
    expect(
      (await DELETE(new NextRequest('http://localhost/api'), { params })).status
    ).toBe(200);
  });

  it('counts only tasks whose newest workspace-cycle link is this cycle', async () => {
    const plain = { board_id: null, deleted: false };
    state.rows = [
      {
        id: 'cycle-1',
        name: 'Cycle',
        deleted: false,
        task_cycle_tasks: [
          // Newer link to another workspace cycle: counted there, not here.
          {
            task_id: 'moved-on',
            task: {
              cycle_links: [
                {
                  cycle_id: 'cycle-1',
                  created_at: '2026-01-01T00:00:00Z',
                  cycle: plain,
                },
                {
                  cycle_id: 'cycle-2',
                  created_at: '2026-02-01T00:00:00Z',
                  cycle: plain,
                },
              ],
            },
          },
          // A newer board-sprint row does not move the task out of here.
          {
            task_id: 'here',
            task: {
              cycle_links: [
                {
                  cycle_id: 'cycle-1',
                  created_at: '2026-01-01T00:00:00Z',
                  cycle: plain,
                },
                {
                  cycle_id: 'sprint-9',
                  created_at: '2026-03-01T00:00:00Z',
                  cycle: { board_id: 'board-1', deleted: false },
                },
              ],
            },
          },
        ],
      },
    ];

    const response = await PUT(putRequest(), { params });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ tasksCount: 1 });
  });

  it('keeps workspace cycles editable before the sprint migration lands', async () => {
    state.boardIdMissing = true;
    state.rows = [{ id: 'cycle-1', name: 'Cycle', task_cycle_tasks: [] }];
    expect((await PUT(putRequest(), { params })).status).toBe(200);
    expect(
      (await DELETE(new NextRequest('http://localhost/api'), { params })).status
    ).toBe(200);
  });
});
