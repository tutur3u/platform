import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  resolveSessionAuthContext: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.resolveSessionAuthContext,
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
}));

import { POST } from './route';

const WS_ID = '071e0fc7-9aa8-42d8-92e5-cc9b3aeec2f1';
const OTHER_WS_ID = '5a4c1f0e-3b2d-4e8f-9a7b-6c5d4e3f2a1b';
const OWN_ACCOUNT = '11111111-1111-4111-8111-111111111111';

type Row = Record<string, unknown>;

const account = (overrides: Row = {}) => ({
  id: OWN_ACCOUNT,
  is_active: true,
  provider: 'microsoft',
  user_id: 'user-1',
  ws_id: WS_ID,
  ...overrides,
});

const insertConnection = vi.fn();
const insertCalendar = vi.fn();
const rpc = vi.fn();

/** Applies the route's filters to in-memory rows and records every insert. */
function query(rows: Row[], onInsert: (values: Row) => void) {
  let matched = rows;
  const settle = async () => ({
    data: matched[0] ?? null,
    error: null,
  });
  const builder: Record<string, unknown> = {
    insert: (values: Row) => {
      onInsert(values);
      matched = [{ id: 'new-row', ...values }];
      return builder;
    },
    maybeSingle: settle,
    select: () => builder,
    single: async () =>
      matched[0]
        ? { data: matched[0], error: null }
        : { data: null, error: { code: 'PGRST116' } },
  };
  for (const name of ['eq', 'is'])
    builder[name] = (column: string, value: unknown) => {
      matched = matched.filter((row) => (row[column] ?? null) === value);
      return builder;
    };
  return builder;
}

function connect(accounts: Row[], body: Row = {}) {
  mocks.resolveSessionAuthContext.mockResolvedValue({
    ok: true,
    supabase: {
      from: (table: string) =>
        query(table === 'calendar_auth_tokens' ? accounts : [], () => {
          throw new Error('The server client adds connections');
        }),
      rpc,
    },
    user: { id: 'user-1' },
  });
  return POST(
    new Request('http://localhost/api/v1/calendar/connections', {
      body: JSON.stringify({
        calendarId: 'provider-calendar-1',
        calendarName: 'Family',
        wsId: WS_ID,
        ...body,
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    })
  );
}

describe('connecting a calendar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc.mockResolvedValue({ data: false, error: null });
    mocks.createAdminClient.mockResolvedValue({
      from: () => query([], insertConnection),
      schema: () => ({ from: () => query([], insertCalendar) }),
    });
  });

  it("connects through the caller's own active account", async () => {
    const response = await connect([account()], { authTokenId: OWN_ACCOUNT });

    expect(response.status).toBe(201);
    expect(insertCalendar).toHaveBeenCalledTimes(1);
    expect(insertConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        auth_token_id: OWN_ACCOUNT,
        provider: 'microsoft',
        ws_id: WS_ID,
      })
    );
  });

  it.each([
    ['another person', { user_id: 'user-2' }],
    ['an inactive account', { is_active: false }],
    ['another workspace', { ws_id: OTHER_WS_ID }],
  ])('answers 404 for the account of %s', async (_label, overrides) => {
    // The permission doesn't lend anyone else's account.
    rpc.mockResolvedValue({ data: true, error: null });

    const response = await connect([account(overrides)], {
      authTokenId: OWN_ACCOUNT,
    });

    expect(response.status).toBe(404);
    expect(insertCalendar).not.toHaveBeenCalled();
    expect(insertConnection).not.toHaveBeenCalled();
  });

  it('answers 403 without an account and without manage_calendar', async () => {
    const response = await connect([account()]);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: 'You do not have permission to manage calendar',
    });
    expect(rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_permission: 'manage_calendar',
      p_user_id: 'user-1',
      p_ws_id: WS_ID,
    });
    expect(insertCalendar).not.toHaveBeenCalled();
    expect(insertConnection).not.toHaveBeenCalled();
  });

  it('answers 500 when the permission lookup fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'down' } });

    expect((await connect([])).status).toBe(500);
    expect(insertCalendar).not.toHaveBeenCalled();
    expect(insertConnection).not.toHaveBeenCalled();
  });

  it('connects without an account for a member with manage_calendar', async () => {
    rpc.mockResolvedValue({ data: true, error: null });

    expect((await connect([])).status).toBe(201);
    expect(insertConnection).toHaveBeenCalledWith(
      expect.objectContaining({ auth_token_id: null, ws_id: WS_ID })
    );
  });

  describe('with the id of a connection as the calendar', () => {
    const CONNECTION_ID = '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const connectId = () =>
      connect([account()], {
        authTokenId: OWN_ACCOUNT,
        calendarId: CONNECTION_ID,
      });
    const stored = (wsId: string) =>
      mocks.createAdminClient.mockResolvedValue({
        from: () =>
          query([{ id: CONNECTION_ID, ws_id: wsId }], insertConnection),
        schema: () => ({ from: () => query([], insertCalendar) }),
      });

    // A colleague's connection is listed with its own id in place of the
    // provider's calendar id. That id is no calendar.
    it('refuses it and saves nothing', async () => {
      stored(WS_ID);

      expect((await connectId()).status).toBe(400);
      expect(insertCalendar).not.toHaveBeenCalled();
      expect(insertConnection).not.toHaveBeenCalled();
    });

    it('says nothing about connections of another workspace', async () => {
      stored(OTHER_WS_ID);

      expect((await connectId()).status).toBe(201);
    });
  });
});
