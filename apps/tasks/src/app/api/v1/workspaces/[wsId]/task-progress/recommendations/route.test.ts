import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceAccessClient,
  type WorkspaceAccessStore,
} from '@/__tests__/workspace-access-store';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
const GUEST_WS_ID = '22222222-2222-4222-8222-222222222222';
const PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const FORMER_WS_ID = '77777777-7777-4777-8777-777777777777';

const STORE: WorkspaceAccessStore = {
  workspaces: [
    { id: GUEST_WS_ID, personal: false, creator_id: OTHER_USER_ID },
    { id: PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
    { id: FORMER_WS_ID, personal: false, creator_id: OTHER_USER_ID },
  ],
  members: [{ ws_id: GUEST_WS_ID, user_id: USER_ID }],
};

const mocks = vi.hoisted(() => ({
  resolveTaskProgressRouteAuth: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(() => Promise.resolve()),
}));

vi.mock('../_utils', () => ({
  isTaskProgressSchemaUnavailableError: () => false,
  logTaskProgressError: vi.fn(),
  resolveTaskProgressRouteAuth: (
    ...args: Parameters<typeof mocks.resolveTaskProgressRouteAuth>
  ) => mocks.resolveTaskProgressRouteAuth(...args),
  taskProgressRouteErrorResponse: () =>
    Response.json({ ok: false }, { status: 500 }),
  taskProgressSchemaUnavailableResponse: () => Response.json({ ok: true }),
}));

/** Documents and goals are empty; workspace reads use the store. */
function createAdmin(store: WorkspaceAccessStore) {
  const access = createWorkspaceAccessClient(store) as unknown as {
    auth: unknown;
    from(table: string): unknown;
  };
  const empty: Record<string, unknown> = {
    select: () => empty,
    eq: () => empty,
    order: () => empty,
    limit: async () => ({ data: [], error: null }),
    count: 0,
  };
  return {
    auth: access.auth,
    from: (table: string) =>
      table === 'workspace_documents' || table === 'task_progress_goals'
        ? empty
        : access.from(table),
    rpc: mocks.rpc,
  };
}

const row = (name: string, wsId: string) => ({
  task_id: `task-${name}`,
  task_name: `Task ${name}`,
  list_data: { board: { id: `board-${name}`, ws_id: wsId } },
});

async function readRecommendations(store = STORE) {
  mocks.resolveTaskProgressRouteAuth.mockResolvedValue({
    sbAdmin: createAdmin(store),
    user: { id: USER_ID },
    wsId: PERSONAL_WS_ID,
  });
  const { GET } = await import('./route');
  return GET(new Request('http://localhost/recommendations') as NextRequest, {
    params: Promise.resolve({ wsId: PERSONAL_WS_ID }),
  });
}

describe('GET task progress recommendations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({
      data: [
        row('own', PERSONAL_WS_ID),
        row('guest', GUEST_WS_ID),
        row('former', FORMER_WS_ID),
      ],
      error: null,
    });
  });

  it('suggests tasks of workspaces the user belongs to now', async () => {
    const response = await readRecommendations();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.nextTasks.map((task: { id: string }) => task.id)).toEqual([
      'task-own',
      'task-guest',
    ]);
  });

  it('suggests tasks of a board shared with the user', async () => {
    const response = await readRecommendations({
      ...STORE,
      shares: [
        {
          board_id: 'board-former',
          permission: 'view',
          shared_with_user_id: USER_ID,
        },
      ],
    });

    const body = await response.json();
    expect(body.nextTasks.map((task: { id: string }) => task.id)).toEqual([
      'task-own',
      'task-guest',
      'task-former',
    ]);
  });

  it('answers 500 when a membership lookup fails', async () => {
    const response = await readRecommendations({
      ...STORE,
      failOn: 'workspace_members',
    });

    expect(response.status).toBe(500);
  });
});
