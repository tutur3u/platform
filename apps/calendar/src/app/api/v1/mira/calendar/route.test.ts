// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/calendar/test-fixtures/fake-supabase';

const WS = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  resolveSession: vi.fn(),
  verifyMembership: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.verifyMembership,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.resolveSession,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventsFromStorage: async (events: unknown) => events,
}));

import { GET } from './route';

function event(id: string, calendarId: string | null) {
  return {
    id,
    title: id,
    description: null,
    location: null,
    color: 'BLUE',
    ws_id: WS,
    start_at: '2026-12-20T09:00:00.000Z',
    end_at: '2026-12-20T10:00:00.000Z',
    provider: calendarId ? 'google' : 'tuturuuu',
    external_calendar_id: calendarId,
    external_event_id: calendarId && `provider-${id}`,
    google_calendar_id: calendarId,
    scheduling_metadata: null,
  };
}

function signIn(granted: boolean) {
  const { client } = fakeSupabase(
    {},
    {
      rpc: (name, args) =>
        granted &&
        name === 'has_workspace_permission' &&
        args.p_permission === 'manage_calendar' &&
        args.p_user_id === USER &&
        args.p_ws_id === WS,
    }
  );
  mocks.resolveSession.mockResolvedValue({
    ok: true,
    supabase: client,
    user: { id: USER },
  });
}

const read = () =>
  GET(new Request(`https://calendar.test/api/v1/mira/calendar?wsId=${WS}`));

describe('upcoming events for Mira', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyMembership.mockResolvedValue({ ok: true });
    mocks.createAdminClient.mockResolvedValue(
      fakeSupabase({
        workspaces: [{ id: WS, personal: false }],
        calendar_connections: [
          {
            ws_id: WS,
            provider: 'google',
            calendar_id: 'on',
            is_enabled: true,
          },
        ],
        workspace_calendar_events: [
          event('own', null),
          event('shown', 'on'),
          event('hidden', 'off'),
        ],
      }).client
    );
  });

  it('returns the events the team shows', async () => {
    signIn(true);

    const response = await read();

    expect(response.status).toBe(200);
    const { events, stats } = await response.json();
    expect(events.map(({ id }: { id: string }) => id)).toEqual([
      'own',
      'shown',
    ]);
    expect(stats).toEqual({ total: 2, encrypted_count: 0 });
  });

  it('answers a member without the calendar permission clearly', async () => {
    signIn(false);

    const response = await read();

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'You do not have permission to manage calendar',
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('answers somebody outside the workspace', async () => {
    signIn(true);
    mocks.verifyMembership.mockResolvedValue({ ok: false });

    const response = await read();

    expect(response.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});
