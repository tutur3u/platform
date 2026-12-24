import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSchedulerStore } from './fake-scheduler-store';

const WS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HABIT_ID = '22222222-2222-4222-8222-222222222222';
const DAYS = ['2026-06-16', '2026-06-17'] as const;

const mocks = vi.hoisted(() => ({ createAdminClient: vi.fn() }));

vi.mock('@tuturuuu/ai/scheduling', () => ({
  getOccurrencesInRange: () =>
    ['2026-06-16', '2026-06-17'].map((day) => new Date(`${day}T00:00:00Z`)),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(async () => ({})),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn(async (wsId: string) => wsId),
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => ({
    authError: null,
    supabase: {},
    user: { id: 'user-1' },
  })),
}));
vi.mock('@/lib/calendar/habit-scheduler', () => ({
  deleteFutureHabitEvents: vi.fn(),
  deleteFutureUnlockedHabitEvents: vi.fn(),
  fetchHabitStreak: vi.fn(async () => ({ current_streak: 0 })),
  scheduleHabit: vi.fn(),
}));
vi.mock('@/lib/habits/access', () => ({
  habitsNotFoundResponse: () => new Response(null, { status: 404 }),
  isHabitsEnabled: vi.fn(async () => true),
}));

import { GET as getHabit } from '@/app/api/v1/workspaces/[wsId]/habits/[habitId]/route';
import { GET as getHistory } from '@/app/api/v1/workspaces/[wsId]/habits/[habitId]/schedule/history/route';
import { GET as getSchedule } from '@/app/api/v1/workspaces/[wsId]/habits/[habitId]/schedule/route';

const event = (id: string, wsId: string, day: string) => ({
  id,
  ws_id: wsId,
  title: `Title of ${id}`,
  color: 'BLUE',
  start_at: `${day}T09:00:00.000Z`,
  end_at: `${day}T10:00:00.000Z`,
});

const link = (eventId: string, day: string) => ({
  id: `link-${eventId}`,
  habit_id: HABIT_ID,
  event_id: eventId,
  occurrence_date: day,
  completed: false,
});

describe.each([
  ['habit', getHabit],
  ['habit schedule', getSchedule],
  ['habit schedule history', getHistory],
] as const)('%s', (_name, read) => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-06-15T10:00:00.000Z'),
      toFake: ['Date'],
    });
    mocks.createAdminClient.mockResolvedValue(
      createFakeSchedulerStore({
        events: [
          event('event-here', WS, DAYS[0]),
          event('event-elsewhere', OTHER_WS, DAYS[1]),
        ],
        habitLinks: [
          link('event-here', DAYS[0]),
          link('event-elsewhere', DAYS[1]),
        ],
        habits: [{ id: HABIT_ID, ws_id: WS, name: 'Read', deleted_at: null }],
      }).client
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the events of its own workspace', async () => {
    const response = await read(
      new NextRequest(`http://localhost/api/v1/workspaces/${WS}/habits`),
      { params: Promise.resolve({ habitId: HABIT_ID, wsId: WS }) }
    );
    const body = JSON.stringify(await response.json());

    expect(response.status).toBe(200);
    expect(body).toContain('event-here');
    expect(body).toContain(`${DAYS[0]}T09:00:00.000Z`);
    expect(body).not.toContain('event-elsewhere');
    expect(body).not.toContain(`${DAYS[1]}T09:00:00.000Z`);
  });
});
