import { beforeEach, describe, expect, it, vi } from 'vitest';

const TASK_ID = '00000000-0000-4000-8000-000000000001';
const WS_ID = '00000000-0000-4000-8000-000000000123';

const state = vi.hoisted(() => ({
  task: null as { deleted_at: string | null; ws_id: string } | null,
  updates: [] as { id: unknown; description: string }[],
}));

const mention = {
  content: [
    { attrs: { entityId: TASK_ID, entityType: 'task' }, type: 'mention' },
    { text: 'kept', type: 'text' },
  ],
  type: 'paragraph',
};

const admin = {
  from: () => ({
    select: () => {
      const filters: Record<string, unknown> = {};
      const query = {
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return query;
        },
        // The list of live tasks that may hold a mention.
        is: async () => ({
          data: [{ description: JSON.stringify(mention), id: 'other-task' }],
          error: null,
        }),
        maybeSingle: async () => ({
          data:
            state.task &&
            filters.id === TASK_ID &&
            filters['task_lists.workspace_boards.ws_id'] === state.task.ws_id
              ? { deleted_at: state.task.deleted_at, id: TASK_ID }
              : null,
          error: null,
        }),
      };
      return query;
    },
    update: ({ description }: { description: string }) => ({
      eq: async (_column: string, id: unknown) => {
        state.updates.push({ description, id });
        return { error: null };
      },
    }),
  }),
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => admin,
  createClient: async () => ({}),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: {},
    user: { id: 'member-1' },
  }),
}));

import { POST } from './route';

const post = (taskId = TASK_ID) =>
  POST(new Request('http://localhost/api', { method: 'POST' }), {
    params: Promise.resolve({ taskId, wsId: WS_ID }),
  });

describe('POST mentions/cleanup', () => {
  beforeEach(() => {
    state.updates = [];
  });

  it.each([
    ['a task in use', { deleted_at: null, ws_id: WS_ID }, 409],
    [
      'a deleted task of another workspace',
      { deleted_at: '2026-12-01', ws_id: 'other' },
      404,
    ],
    ['an unknown task', null, 404],
  ])('keeps mentions of %s', async (_name, task, status) => {
    state.task = task;

    expect((await post()).status).toBe(status);
    expect(state.updates).toEqual([]);
  });

  it('answers 404 for a malformed task id', async () => {
    expect((await post('not-an-id')).status).toBe(404);
  });

  it('removes mentions of a deleted task', async () => {
    state.task = { deleted_at: '2026-12-01', ws_id: WS_ID };

    expect((await post()).status).toBe(200);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.id).toBe('other-task');
    expect(state.updates[0]?.description).not.toContain(TASK_ID);
    expect(state.updates[0]?.description).toContain('kept');
  });
});
