import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  dashboardUpdate: vi.fn(),
  fetchMicrosoftEvents: vi.fn(),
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
  ensureValidToken: async () => ({
    accessToken: 'access-token',
    expiresAt: null,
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
  fetchMicrosoftEvents: mocks.fetchMicrosoftEvents,
}));

import { POST } from './route';
import { createSyncAdminSupabaseMock } from './sync-route.test-helpers';

const WS_ID = '071e0fc7-9aa8-42d8-92e5-cc9b3aeec2f1';
const OWN = 'member-id';
const COLLEAGUE = 'colleague-id';

async function sync(
  direction: string,
  options: Parameters<typeof createSyncAdminSupabaseMock>[1]
) {
  const db = createSyncAdminSupabaseMock(mocks.dashboardUpdate, options);
  mocks.createAdminClient.mockResolvedValue(db);
  const response = await POST(
    new Request(`http://localhost/api/v1/workspaces/${WS_ID}/calendar/sync`, {
      body: JSON.stringify({ direction }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }) as never,
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
  return { db, response };
}

function startedRun(db: ReturnType<typeof createSyncAdminSupabaseMock>) {
  return db.from.mock.calls.some(
    ([table]) => table === 'calendar_sync_dashboard'
  );
}

describe('what a person can sync by hand', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fetchMicrosoftEvents.mockResolvedValue([]);
    mocks.performIncrementalActiveSync.mockResolvedValue({
      eventsDeleted: 0,
      eventsInserted: 1,
      eventsUpdated: 0,
    });
    mocks.resolveSessionAuthContext.mockResolvedValue({
      ok: true,
      supabase: { auth: {} },
      user: { id: OWN },
    });
  });

  it('brings in the accounts of the whole workspace for every member', async () => {
    const { response } = await sync('inbound', {
      googleAccountOwner: COLLEAGUE,
    });
    expect(response.status).toBe(200);
    expect(mocks.performIncrementalActiveSync).toHaveBeenCalledTimes(1);
    expect(mocks.fetchMicrosoftEvents).toHaveBeenCalledTimes(1);
  });

  it.each(['outbound', 'both'])(
    'runs %s with manage_calendar',
    async (direction) => {
      const { db, response } = await sync(direction, { managesCalendar: true });
      expect(response.status).toBe(200);
      expect(db.rpc).toHaveBeenCalledWith('has_workspace_permission', {
        p_ws_id: WS_ID,
        p_user_id: OWN,
        p_permission: 'manage_calendar',
      });
      expect(startedRun(db)).toBe(true);
    }
  );

  it.each(['outbound', 'both'])(
    'answers %s with 403 without manage_calendar',
    async (direction) => {
      const { db, response } = await sync(direction, {
        googleAccountOwner: OWN,
      });
      expect(response.status).toBe(403);
      expect((await response.json()).error).toContain('manage_calendar');
      expect(startedRun(db)).toBe(false);
      expect(mocks.performIncrementalActiveSync).not.toHaveBeenCalled();
    }
  );

  it('starts nothing when the permission cannot be checked', async () => {
    const { db, response } = await sync('both', {
      managesCalendar: true,
      permissionError: { message: 'database details' },
    });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('details');
    expect(startedRun(db)).toBe(false);
    expect(mocks.performIncrementalActiveSync).not.toHaveBeenCalled();
  });

  it('records nothing and says why when the person switched imports off', async () => {
    const { db, response } = await sync('inbound', {
      importsChanges: false,
      // Also right after someone else's run.
      recentRuns: [
        { status: 'completed', start_time: new Date().toISOString() },
      ],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      skipped: true,
      code: 'sync_switched_off',
      direction: 'inbound',
      message: expect.stringContaining('Nothing was synced'),
    });
    expect(db.dashboardInsert).not.toHaveBeenCalled();
    expect(mocks.performIncrementalActiveSync).not.toHaveBeenCalled();
  });

  it('records a run that only sends events as outbound', async () => {
    const { db, response } = await sync('both', {
      importsChanges: false,
      managesCalendar: true,
      sendsChanges: true,
    });
    expect(response.status).toBe(200);
    expect(db.dashboardInsert).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'outbound' })
    );
    expect(mocks.performIncrementalActiveSync).not.toHaveBeenCalled();
  });
});
