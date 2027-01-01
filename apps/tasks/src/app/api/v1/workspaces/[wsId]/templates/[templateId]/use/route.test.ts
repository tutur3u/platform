import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const m = vi.hoisted(() => ({
  adminFrom: vi.fn(),
  from: vi.fn(),
  lists: [
    { name: 'A', position: 7, tasks: [{ name: 'alpha' }] },
    { name: 'B', position: 0, tasks: [{ name: 'beta' }] },
    { name: 'C', position: 7, tasks: [{ name: 'gamma' }] },
  ],
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: () => ({ containsPermission: () => true }),
  normalizeWorkspaceId: (id: string) => id,
  verifyWorkspaceMembershipType: () => ({ ok: true }),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (fn: (req: NextRequest, auth: unknown, params: unknown) => unknown) =>
    (req: NextRequest) =>
      fn(req, {}, { templateId: 'template', wsId: 'team' }),
}));
vi.mock('../../_lib', () => ({
  BOARD_TEMPLATES_APP_SESSION_AUTH: true,
  parseTemplateId: () => true,
  createBoardTemplatesRouteContext: () => ({
    user: { id: 'user' },
    wsId: 'team',
    sbAdmin: { from: m.adminFrom },
    supabase: m,
  }),
  fetchAccessibleBoardTemplate: () => ({
    template: { content: { lists: m.lists } },
  }),
  handleTemplateRouteError: (err: Error) => {
    throw err;
  },
}));
const tasks = vi.fn();
const saved = new Map<string, string>();
let fail: string;
beforeEach(() => {
  fail = '';
  tasks.mockReset();
  saved.clear();
  const client = (table: string) => ({
    delete: () => ({ eq: () => ({ error: null }) }),
    select: () => ({
      eq: () => ({ single: () => ({ data: { content: { lists: m.lists } } }) }),
    }),
    insert: (rows: Array<{ id?: string; name: string; position: number }>) => {
      if (table === 'workspace_boards')
        return {
          select: () => ({ single: () => ({ data: { id: 'board' } }) }),
        };
      if (table === 'tasks') tasks(rows);
      if (table === 'task_lists')
        for (const row of rows) saved.set(row.name, row.id ?? row.name);
      const result =
        table === fail
          ? { error: { message: 'failed' } }
          : { count: rows.length };
      return {
        ...result,
        select: () => ({
          ...result,
          data: rows
            .map((row) => ({ ...row, id: row.id ?? row.name }))
            .reverse(),
        }),
      };
    },
  });
  m.adminFrom.mockImplementation(client);
  m.from.mockImplementation((table: string) => {
    if (table === 'tasks')
      throw new Error('Tasks are written with server access');
    return client(table);
  });
});
async function useTemplate() {
  const id = '01234567-89ab-4def-8123-456789abcdef';
  return POST(
    new NextRequest('https://example.test/templates', {
      method: 'POST',
      body: JSON.stringify({ boardName: 'Plan' }),
    }),
    { params: Promise.resolve({ wsId: id, templateId: id }) }
  );
}
it('keeps tasks with their lists for sparse and repeated positions', async () => {
  const response = await useTemplate();
  expect(response.status).toBe(200);
  expect(tasks).toHaveBeenCalledOnce();
  const rows = tasks.mock.calls[0]?.[0];
  expect(rows).toHaveLength(3);
  expect(new Set(saved.values()).size).toBe(3);
  for (const [index, list] of m.lists.entries()) {
    expect(rows[index].name).toBe(list.tasks[0]?.name);
    expect(rows[index].list_id).toBe(saved.get(list.name));
  }
});
it.each(['task_lists', 'tasks'])(
  'does not report success after a failed %s insert',
  async (table) => {
    fail = table;
    const response = await useTemplate();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      boardId: 'board',
      error: expect.stringContaining('Board created'),
    });
    if (table === 'task_lists') expect(tasks).not.toHaveBeenCalled();
  }
);
