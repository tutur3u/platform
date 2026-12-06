import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const WS_ID = '22222222-2222-4222-8222-222222222222';

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const supabase = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === 'user_board_list_overrides') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => Promise.resolve({ data: [], error: null })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return { rpc, supabase };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('Admin client is not expected in this route test');
  }),
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn((wsId: string) => Promise.resolve(wsId)),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: { supabase: typeof mocks.supabase; user: { id: string } }
      ) => Promise<Response>
    ) =>
    (request: NextRequest) =>
      handler(request, { supabase: mocks.supabase, user: { id: USER_ID } }),
}));

async function readDashboard() {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/v1/users/me/tasks?wsId=${WS_ID}&isPersonal=false`
    ) as NextRequest
  );
}

describe('GET /api/v1/users/me/tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('returns empty buckets when the caller has no tasks', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const response = await readDashboard();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      overdue: [],
      today: [],
      upcoming: [],
      totalActiveTasks: 0,
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_user_tasks_with_relations',
      expect.objectContaining({ p_user_id: USER_ID, p_ws_id: WS_ID })
    );
  });

  it('maps a workspace access denial to a generic 403', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Workspace access denied' },
    });

    const response = await readDashboard();
    const body = await response.text();

    expect(response.status).toBe(403);
    expect(JSON.parse(body)).toEqual({ error: 'Forbidden' });
    expect(body).not.toContain('Workspace access denied');
  });

  it('keeps other RPC failures as 500', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'internal failure' },
    });

    const response = await readDashboard();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to fetch tasks',
    });
  });
});
