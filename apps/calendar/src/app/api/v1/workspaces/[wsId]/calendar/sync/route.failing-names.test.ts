import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  dashboardUpdate: vi.fn(),
  performIncrementalActiveSync: vi.fn(),
  resolveSessionAuthContext: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

vi.mock('@/lib/calendar/incremental-active-sync', () => ({
  performIncrementalActiveSync: mocks.performIncrementalActiveSync,
}));

vi.mock('@/lib/calendar/token-refresh', () => ({
  ensureValidToken: async (
    _client: unknown,
    token: Record<string, unknown>
  ) => ({
    accessToken: token.access_token,
    refreshed: false,
  }),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.resolveSessionAuthContext,
}));

vi.mock('@tuturuuu/microsoft', () => ({ createGraphClient: vi.fn() }));

vi.mock('@/lib/calendar/provider-sync-network', () => ({
  createSyncGraphClient: vi.fn(),
}));

vi.mock('@tuturuuu/microsoft/calendar', () => ({
  convertMicrosoftEventToWorkspaceFormat: vi.fn(),
  fetchMicrosoftEvents: async () => [],
}));

import { POST } from './route';
import { createSyncAdminSupabaseMock } from './sync-route.test-helpers';

const WS_ID = '071e0fc7-9aa8-42d8-92e5-cc9b3aeec2f1';

function failingNameFor(
  options: Parameters<typeof createSyncAdminSupabaseMock>[1]
) {
  return failingNameFrom(
    createSyncAdminSupabaseMock(mocks.dashboardUpdate, options)
  );
}

async function failingNameFrom(
  db: ReturnType<typeof createSyncAdminSupabaseMock>
) {
  mocks.createAdminClient.mockResolvedValue(db);
  const response = await POST(
    new Request(`http://localhost/api/v1/workspaces/${WS_ID}/calendar/sync`, {
      body: JSON.stringify({ direction: 'inbound' }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }) as never,
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
  const { summary } = await response.json();
  expect(summary.google.failedCalendars).toHaveLength(1);
  expect(summary.google.failedCalendars[0].connectionId).toBe(
    'primary-connection'
  );
  return summary.google.failedCalendars[0].calendarName;
}

describe('names of failing calendars after a sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.performIncrementalActiveSync.mockRejectedValue(
      new Error('invalid_request')
    );
    mocks.resolveSessionAuthContext.mockResolvedValue({
      ok: true,
      supabase: { auth: {} },
      user: { id: 'manual-user-id' },
    });
  });

  it("hides the name of a colleague's calendar once the permission is gone", async () => {
    const db = createSyncAdminSupabaseMock(mocks.dashboardUpdate, {
      googleAccountOwner: 'user-2',
    });
    // The person loses the permission while the sync is running.
    db.rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await failingNameFrom(db)).toBe('Calendar');
    // The record of the run keeps it for those who may see it.
    expect(mocks.dashboardUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        error_stack_trace: expect.stringContaining('"calendarName":"Primary"'),
      })
    );
  });

  it.each([
    ['the owner of the account', { googleAccountOwner: 'manual-user-id' }],
    [
      'someone with manage_calendar',
      { googleAccountOwner: 'user-2', managesCalendar: true },
    ],
  ])('names the calendar for %s', async (_label, options) => {
    expect(await failingNameFor(options)).toBe('Primary');
  });
});
