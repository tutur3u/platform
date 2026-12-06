import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const WS_ID = '22222222-2222-4222-8222-222222222222';

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const statsMaybeSingle = vi.fn();
  const supabase = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === 'mira_daily_stats') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({ maybeSingle: statsMaybeSingle })),
            })),
          })),
        };
      }
      if (table === 'task_lists') {
        return {
          select: vi.fn(() => ({
            in: vi.fn(() => Promise.resolve({ data: [], error: null })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return {
    resolveAuthenticatedSessionUser: vi.fn(),
    rpc,
    statsMaybeSingle,
    supabase,
  };
});

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(() => Promise.resolve()),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(() => Promise.resolve(mocks.supabase)),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof mocks.resolveAuthenticatedSessionUser>
  ) => mocks.resolveAuthenticatedSessionUser(...args),
}));

async function readMiraTasks() {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/v1/mira/tasks?wsId=${WS_ID}&isPersonal=false`
    )
  );
}

describe('GET /api/v1/mira/tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: USER_ID },
      supabase: mocks.supabase,
    });
    mocks.statsMaybeSingle.mockResolvedValue({
      data: { tasks_completed: 2 },
      error: null,
    });
  });

  it('returns categorized tasks for an accessible workspace', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const response = await readMiraTasks();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      overdue: [],
      today: [],
      upcoming: [],
      stats: { total: 0, completed_today: 2 },
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_user_accessible_tasks',
      expect.objectContaining({ p_user_id: USER_ID, p_ws_id: WS_ID })
    );
  });

  it('maps a workspace access denial to a generic 403', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Workspace access denied' },
    });

    const response = await readMiraTasks();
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

    const response = await readMiraTasks();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to fetch tasks',
    });
  });
});
