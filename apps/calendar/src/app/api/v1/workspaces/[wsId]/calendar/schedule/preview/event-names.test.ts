// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/calendar/test-fixtures/fake-supabase';

const WS = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';

const mocks = vi.hoisted(() => ({ canReadEvents: true, db: null as any }));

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
vi.mock('@/lib/calendar/schedulable-tasks', () => ({
  fetchSchedulableTasksForWorkspace: async () => [],
}));

import { POST } from './route';

function event(id: string, calendarId: string | null, locked: boolean) {
  return {
    id,
    title: `title of ${id}`,
    ws_id: WS,
    start_at: '2026-12-21T09:00:00.000Z',
    end_at: '2026-12-21T10:00:00.000Z',
    color: 'BLUE',
    locked,
    provider: calendarId ? 'google' : 'tuturuuu',
    external_calendar_id: calendarId,
    google_calendar_id: calendarId,
    scheduling_metadata: null,
  };
}

async function preview() {
  const response = await POST(
    new Request(`https://calendar.test/workspaces/${WS}/preview`, {
      method: 'POST',
      body: JSON.stringify({ clientTimezone: 'UTC' }),
    }) as Parameters<typeof POST>[0],
    { params: Promise.resolve({ wsId: WS }) }
  );
  expect(response.status).toBe(200);
  const body = await response.json();
  return {
    text: JSON.stringify(body),
    locked: body.lockedEvents.map(({ id }: { id: string }) => id),
    affected: body.affectedEventIds,
  };
}

describe('events named in a schedule preview', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-20T08:00:00.000Z') });
    mocks.canReadEvents = true;
    mocks.db = fakeSupabase(
      {
        workspaces: [{ id: WS, personal: false, timezone: 'UTC' }],
        calendar_connections: [
          {
            ws_id: WS,
            provider: 'google',
            calendar_id: 'on',
            is_enabled: true,
          },
        ],
        workspace_calendar_events: [
          event('own', null, true),
          event('shown', 'on', false),
          event('hidden-locked', 'off', true),
          event('hidden', 'off', false),
        ],
      },
      {
        rpc: (name, args) =>
          mocks.canReadEvents &&
          name === 'has_workspace_permission' &&
          args.p_permission === 'manage_calendar' &&
          args.p_user_id === USER &&
          args.p_ws_id === WS,
      }
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('are those the workspace shows', async () => {
    const answer = await preview();

    expect(answer.locked).toEqual(['own']);
    expect(answer.affected).toEqual(['shown']);
    expect(answer.text).not.toContain('hidden');
  });

  it('are none for a member who cannot read the events list', async () => {
    mocks.canReadEvents = false;

    const answer = await preview();

    expect(answer.locked).toEqual([]);
    expect(answer.affected).toEqual([]);
    expect(answer.text).not.toContain('title of');
  });
});
