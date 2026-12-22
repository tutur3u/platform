import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const CALENDAR_ID = '44444444-4444-4444-8444-444444444444';
const CALENDAR = { id: CALENDAR_ID, name: 'Team', is_system: false };

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  /** Every insert, update and delete the route sends to the database. */
  write: vi.fn(),
  membership: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => mocks.admin(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: (...args: unknown[]) =>
    mocks.membership(...args),
}));
vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
}));
vi.mock('@/lib/cli-calendar-read', () => ({
  CLI_CALENDAR_READ_AUTH: {},
  getCliCalendarRead: () => null,
  refuseCliCalendarRead: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    supabase: { rpc: mocks.rpc },
    user: { id: USER_ID },
  }),
}));

import { DELETE, GET, PATCH, POST } from './route';

function createQuery(table: string) {
  const query: Record<string, unknown> = {
    // A list read or a write is awaited on the query itself.
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: [CALENDAR], error: null }),
    maybeSingle: async () => ({ data: CALENDAR, error: null }),
    single: async () => ({ data: CALENDAR, error: null }),
  };
  for (const name of ['select', 'eq', 'order', 'limit'])
    query[name] = () => query;
  for (const name of ['insert', 'update', 'delete'])
    query[name] = (values?: unknown) => {
      mocks.write(name, table, values);
      return query;
    };
  return query;
}

const URL_BASE = `http://localhost/api/v1/workspaces/${WS_ID}/calendars`;
const params = { params: Promise.resolve({ wsId: WS_ID }) };
const withBody = (method: string, body: unknown) =>
  new Request(URL_BASE, { body: JSON.stringify(body), method });

const read = () => GET(new Request(URL_BASE), params);
const WRITES: [string, string, () => Promise<Response>, number][] = [
  [
    'POST',
    'insert',
    () => POST(withBody('POST', { name: 'Team' }), params),
    201,
  ],
  [
    'PATCH',
    'update',
    () =>
      PATCH(withBody('PATCH', { id: CALENDAR_ID, is_enabled: false }), params),
    200,
  ],
  [
    'DELETE',
    'delete',
    () =>
      DELETE(
        new Request(`${URL_BASE}?id=${CALENDAR_ID}`, { method: 'DELETE' }),
        params
      ),
    200,
  ],
];

describe('workspace calendars permission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const from = (table: string) => createQuery(table);
    mocks.admin.mockResolvedValue({ from, schema: () => ({ from }) });
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
  });

  it.each(WRITES)(
    '%s writes for a member with manage_calendar',
    async (_method, operation, call, status) => {
      expect((await call()).status).toBe(status);
      expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
        p_permission: 'manage_calendar',
        p_user_id: USER_ID,
        p_ws_id: WS_ID,
      });
      expect(mocks.write).toHaveBeenCalledWith(
        operation,
        'workspace_calendars',
        operation === 'delete' ? undefined : expect.any(Object)
      );
    }
  );

  it.each(WRITES)(
    '%s answers 403 for a member without manage_calendar',
    async (_method, _operation, call) => {
      mocks.rpc.mockResolvedValue({ data: false, error: null });

      const response = await call();

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({
        error: 'You do not have permission to manage calendar',
      });
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );

  it.each(WRITES)(
    '%s answers 500 when the permission lookup fails',
    async (_method, _operation, call) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });

      expect((await call()).status).toBe(500);
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );

  it.each(WRITES)(
    '%s answers 403 for a non-member',
    async (_method, _operation, call) => {
      mocks.membership.mockResolvedValue({
        error: 'membership_missing',
        ok: false,
      });

      expect((await call()).status).toBe(403);
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );

  it.each([true, false])(
    'lists calendars for a member and reports canManage %s',
    async (canManage) => {
      mocks.rpc.mockResolvedValue({ data: canManage, error: null });

      const response = await read();

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        calendars: [CALENDAR],
        canManage,
        grouped: { custom: [CALENDAR], system: [] },
        total: 1,
      });
    }
  );

  it('still lists calendars when the permission lookup fails', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });

    const response = await read();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.total).toBe(1);
    expect(body).not.toHaveProperty('canManage');
  });
});
