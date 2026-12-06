import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const VICTIM_ID = '44444444-4444-4444-8444-444444444444';
const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const OWN_PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const VICTIM_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';

type Row = Record<string, unknown>;

// The caller holds a legacy MEMBER row in the victim's personal workspace, so
// the MEMBER-type check passes there; only the personal rule refuses it.
const WORKSPACES: Row[] = [
  { id: TEAM_WS_ID, personal: false, creator_id: VICTIM_ID },
  { id: OWN_PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
  { id: VICTIM_PERSONAL_WS_ID, personal: true, creator_id: VICTIM_ID },
];
const MEMBERS: Row[] = [
  { ws_id: TEAM_WS_ID, user_id: USER_ID },
  { ws_id: OWN_PERSONAL_WS_ID, user_id: USER_ID },
  { ws_id: VICTIM_PERSONAL_WS_ID, user_id: USER_ID },
];

/** An admin client that answers workspace and member lookups by filter. */
function createAdminStub(failOn?: string) {
  const tables: Record<string, Row[]> = {
    workspaces: WORKSPACES,
    workspace_members: MEMBERS,
  };
  return {
    schema: vi.fn(() => ({})),
    from(table: string) {
      const rows = tables[table];
      if (!rows) throw new Error(`Unexpected table: ${table}`);
      let columns: string[] = [];
      const filters: Array<[string, unknown]> = [];
      const builder = {
        select(selection: string) {
          columns = selection.split(',').map((column) => column.trim());
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          if (failOn === table) {
            return { data: null, error: { message: 'lookup failed' } };
          }
          const matches = rows.filter((row) =>
            filters.every(([column, value]) => row[column] === value)
          );
          if (matches.length > 1) {
            return { data: null, error: { message: 'multiple rows' } };
          }
          const [match] = matches;
          return {
            data: match
              ? Object.fromEntries(columns.map((c) => [c, match[c]]))
              : null,
            error: null,
          };
        },
      };
      return builder;
    },
  };
}

const mocks = vi.hoisted(() => ({
  admin: null as unknown,
  fetchSchedulableTasksForWorkspace: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
  createClient: vi.fn(() => Promise.resolve({})),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn((wsId: string) => Promise.resolve(wsId)),
  verifyWorkspaceMembershipType: (
    ...args: Parameters<typeof mocks.verifyWorkspaceMembershipType>
  ) => mocks.verifyWorkspaceMembershipType(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: vi.fn(() =>
    Promise.resolve({ ok: true, supabase: {}, user: { id: USER_ID } })
  ),
}));

vi.mock('@/lib/calendar/schedulable-tasks', () => ({
  fetchSchedulableTasksForWorkspace: (
    ...args: Parameters<typeof mocks.fetchSchedulableTasksForWorkspace>
  ) => mocks.fetchSchedulableTasksForWorkspace(...args),
}));

const params = (wsId: string) => ({ params: Promise.resolve({ wsId }) });
const url = (wsId: string, path: string) =>
  `http://localhost/api/v1/workspaces/${wsId}/calendar/${path}`;

// Each handler that reads tasks through the service role, by name.
const HANDLERS: Array<[string, (wsId: string) => Promise<Response>, string]> = [
  [
    'GET schedulable-tasks',
    async (wsId) => {
      const { GET } = await import('./schedulable-tasks/route');
      return GET(new Request(url(wsId, 'schedulable-tasks')), params(wsId));
    },
    'Forbidden',
  ],
  [
    'POST schedule/preview',
    async (wsId) => {
      const { POST } = await import('./schedule/preview/route');
      return POST(
        new Request(url(wsId, 'schedule/preview'), {
          method: 'POST',
          body: '{}',
        }) as NextRequest,
        params(wsId)
      );
    },
    "You don't have access to this workspace",
  ],
  [
    'POST schedule',
    async (wsId) => {
      const { POST } = await import('./schedule/route');
      return POST(
        new Request(url(wsId, 'schedule'), {
          method: 'POST',
          body: '{}',
        }) as NextRequest,
        params(wsId)
      );
    },
    "You don't have access to this workspace",
  ],
  [
    'GET schedule',
    async (wsId) => {
      const { GET } = await import('./schedule/route');
      return GET(
        new Request(url(wsId, 'schedule')) as NextRequest,
        params(wsId)
      );
    },
    "You don't have access to this workspace",
  ],
];

describe('calendar task routes refuse workspaces the caller cannot read', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.admin = createAdminStub();
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.fetchSchedulableTasksForWorkspace.mockResolvedValue([]);
  });

  it.each(HANDLERS)(
    "%s refuses another user's personal workspace despite a legacy MEMBER row",
    async (_name, call, denied) => {
      const response = await call(VICTIM_PERSONAL_WS_ID);

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({ error: denied });
      expect(mocks.fetchSchedulableTasksForWorkspace).not.toHaveBeenCalled();
    }
  );

  it.each(HANDLERS)(
    '%s answers 500 when the scope lookup fails',
    async (_name, call) => {
      mocks.admin = createAdminStub('workspace_members');

      const response = await call(TEAM_WS_ID);

      expect(response.status).toBe(500);
      expect(mocks.fetchSchedulableTasksForWorkspace).not.toHaveBeenCalled();
    }
  );
});

describe('refuseCalendarTaskWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.admin = createAdminStub();
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  });

  const refuse = async (wsId: string) => {
    const { refuseCalendarTaskWorkspace } =
      await import('@/lib/calendar/task-workspace-access');
    return refuseCalendarTaskWorkspace({
      sbAdmin: mocks.admin as never,
      supabase: {} as never,
      userId: USER_ID,
      wsId,
      messages: { lookupFailed: 'failed', denied: 'denied' },
    });
  };

  it.each([
    ['their own personal workspace', OWN_PERSONAL_WS_ID],
    ['a workspace they are a member of', TEAM_WS_ID],
  ])('admits %s', async (_label, wsId) => {
    await expect(refuse(wsId)).resolves.toBeNull();
  });

  it('keeps refusing a caller without a MEMBER row', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    const response = await refuse(TEAM_WS_ID);

    expect(response?.status).toBe(403);
  });
});
