// @vitest-environment node
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/calendar/test-fixtures/fake-supabase';

const WS = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';
const READABLE = '00000000-0000-4000-8000-0000000000c1';
const UNREADABLE = '00000000-0000-4000-8000-0000000000c2';

const mocks = vi.hoisted(() => ({ db: null as any }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => mocks.db.client,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    supabase: mocks.db.client,
    user: { id: USER },
  }),
}));
vi.mock('@/lib/calendar/task-workspace-access', () => ({
  refuseCalendarTaskWorkspace: async () => null,
}));
vi.mock('@/lib/calendar/habit-skips', () => ({
  listActiveHabitSkipDates: async () => [],
}));
vi.mock('@/lib/calendar/schedulable-tasks', () => ({
  fetchSchedulableTasksForWorkspace: async () => [],
}));
vi.mock('@/lib/workspace-encryption', () => ({
  // Only the row stored as 'readable' can be decrypted.
  decryptEventsFromStorage: async (events: Record<string, unknown>[]) =>
    events.map((event) =>
      event.title === 'readable'
        ? { ...event, title: 'Planning', is_encrypted: false }
        : event
    ),
}));

import { POST } from '@/app/api/v1/workspaces/[wsId]/calendar/schedule/preview/route';

const TOMORROW = new Date(Date.now() + 86_400_000);
function stored(id: string, title: string, hour: number) {
  const start = new Date(TOMORROW);
  start.setUTCHours(hour, 0, 0, 0);
  return {
    id,
    ws_id: WS,
    title,
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
    locked: true,
    color: 'BLUE',
    is_encrypted: true,
  };
}

beforeEach(() => {
  mocks.db = fakeSupabase(
    { workspaces: [{ id: WS, personal: false, timezone: 'UTC' }] },
    { rpc: () => true }
  );
});

describe('schedule preview of encrypted events', () => {
  it('names an event it can read and only blocks the time of others', async () => {
    const unreadable = stored(UNREADABLE, 'unreadable-text', 11);
    mocks.db.tables.workspace_calendar_events = [
      stored(READABLE, 'readable', 9),
      unreadable,
    ];

    const response = await POST(
      new Request('https://calendar.example.com/schedule/preview', {
        method: 'POST',
        body: JSON.stringify({ clientTimezone: 'UTC' }),
        headers: { 'content-type': 'application/json' },
      }) as unknown as NextRequest,
      { params: Promise.resolve({ wsId: WS }) }
    );

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('unreadable-text');
    expect(JSON.parse(text).lockedEvents).toEqual([
      expect.objectContaining({ id: READABLE, title: 'Planning' }),
      expect.objectContaining({
        id: UNREADABLE,
        title: '',
        start_at: unreadable.start_at,
      }),
    ]);
  });
});
