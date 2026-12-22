import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  habitsEnabled: vi.fn(),
  membership: vi.fn(),
  session: vi.fn(),
}));

vi.mock('@tuturuuu/ai/scheduling', () => ({ getOccurrencesInRange: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({})),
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
vi.mock('@/lib/habits/access', () => ({
  habitsNotFoundResponse: () =>
    Response.json({ error: 'Not found' }, { status: 404 }),
  isHabitsEnabled: mocks.habitsEnabled,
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
    mocks.habitsEnabled.mockResolvedValue(false);
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.session.mockResolvedValue({
      authError: null,
      supabase: {},
      user: { id: 'user-1' },
    });
  });

  it('asks for sign-in before it reads the workspace setting', async () => {
    mocks.session.mockResolvedValue({
      authError: null,
      supabase: null,
      user: null,
    });
    expect((await call(method)).status).toBe(401);
    expect(mocks.habitsEnabled).not.toHaveBeenCalled();
  });

  it('checks membership before it reads the workspace setting', async () => {
    mocks.membership.mockResolvedValue({ ok: false });
    expect((await call(method)).status).toBe(403);
    expect(mocks.habitsEnabled).not.toHaveBeenCalled();
  });

  it('answers a member with 404 when habits are off', async () => {
    expect((await call(method)).status).toBe(404);
    expect(mocks.habitsEnabled).toHaveBeenCalledWith(wsId);
  });
});
