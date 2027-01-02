import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  eq: vi.fn(),
  from: vi.fn(),
  membership: vi.fn(),
  session: vi.fn(),
}));

vi.mock('@tuturuuu/ai/scheduling', () => ({ getOccurrencesInRange: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.session,
}));
vi.mock('@/lib/calendar/habit-scheduler', () => ({
  deleteFutureHabitEvents: vi.fn(),
  deleteFutureUnlockedHabitEvents: vi.fn(),
  scheduleHabit: vi.fn(),
}));
vi.mock('@/lib/calendar/habit-skips', () => ({
  listHabitSkipHistory: vi.fn(),
}));

import { GET, POST } from './route';

const wsId = '11111111-1111-4111-8111-111111111111';
const habitId = '22222222-2222-4222-8222-222222222222';

const call = (method: 'GET' | 'POST') =>
  (method === 'GET' ? GET : POST)(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${wsId}/habits/${habitId}/schedule`,
      { method }
    ),
    { params: Promise.resolve({ habitId, wsId }) }
  );

describe.each(['GET', 'POST'] as const)('habit schedule %s', (method) => {
  beforeEach(() => {
    vi.clearAllMocks();
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => {
        mocks.eq(...args);
        return query;
      },
      is: () => query,
      single: async () => ({ data: null, error: { code: 'PGRST116' } }),
    };
    mocks.from.mockReturnValue(query);
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.session.mockResolvedValue({
      authError: null,
      supabase: {},
      user: { id: 'user-1' },
    });
  });

  it('asks for sign-in before it reads the habit', async () => {
    mocks.session.mockResolvedValue({
      authError: null,
      supabase: null,
      user: null,
    });
    expect((await call(method)).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('checks membership before it reads the habit', async () => {
    mocks.membership.mockResolvedValue({ ok: false });
    expect((await call(method)).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('looks the habit up for a member, in this workspace only', async () => {
    expect((await call(method)).status).toBe(404);
    expect(mocks.from).toHaveBeenCalledWith('workspace_habits');
    expect(mocks.eq).toHaveBeenCalledWith('ws_id', wsId);
  });
});
