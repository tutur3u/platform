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

import { DELETE, PATCH } from './route';

const WS_ID = '071e0fc7-9aa8-42d8-92e5-cc9b3aeec2f1';
const OTHER_WS_ID = '5a4c1f0e-3b2d-4e8f-9a7b-6c5d4e3f2a1b';
const CONNECTION_ID = '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OWN_ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';

type Row = Record<string, unknown>;
type Result = { data: unknown; error: unknown };

const rpc = vi.fn();
const write = vi.fn();
let accounts: Row[];
let accountError: unknown;
let connections: Row[];

/** Applies the route's filters to in-memory rows and records every write. */
function query(table: string) {
  const isAccounts = table === 'calendar_auth_tokens';
  let matched = isAccounts ? accounts : connections;
  let pending: Row | null = null;
  const settle = (): Result => {
    if (isAccounts && accountError) return { data: null, error: accountError };
    if (pending && matched.length > 0) write(pending);
    return { data: matched, error: null };
  };
  const one = async (): Promise<Result> => {
    const { data, error } = settle();
    return { data: (data as Row[] | null)?.[0] ?? null, error };
  };
  const builder: Record<string, unknown> = {
    delete: () => {
      pending = { deleted: true };
      return builder;
    },
    maybeSingle: one,
    select: () => builder,
    single: one,
    then: (resolve: (value: Result) => unknown) => resolve(settle()),
    update: (values: Row) => {
      pending = values;
      return builder;
    },
  };
  for (const name of ['eq', 'is'])
    builder[name] = (column: string, value: unknown) => {
      matched = matched.filter((row) => row[column] === value);
      return builder;
    };
  return builder;
}

const patch = (body: Row) =>
  PATCH(
    new Request('http://localhost/api/v1/calendar/connections', {
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
    })
  );

const remove = () =>
  DELETE(
    new Request(
      `http://localhost/api/v1/calendar/connections?id=${CONNECTION_ID}`,
      { method: 'DELETE' }
    )
  );

function connectThrough(accountId: string | null) {
  connections = [
    {
      auth_token_id: accountId,
      calendar_id: 'calendar-1',
      calendar_name: 'Private name',
      id: CONNECTION_ID,
      ws_id: WS_ID,
    },
  ];
}

const allowManaging = () => rpc.mockResolvedValue({ data: true, error: null });

describe('changing a calendar connection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc.mockResolvedValue({ data: false, error: null });
    accountError = null;
    accounts = [
      { id: OWN_ACCOUNT, user_id: 'user-1', ws_id: WS_ID },
      { id: OTHER_ACCOUNT, user_id: 'user-2', ws_id: WS_ID },
    ];
    mocks.resolveSessionAuthContext.mockResolvedValue({
      ok: true,
      supabase: {
        from: (table: string) => {
          if (table === 'calendar_connections')
            throw new Error('Only the server client reads connections');
          return query(table);
        },
        rpc,
      },
      user: { id: 'user-1' },
    });
    mocks.createAdminClient.mockResolvedValue({ from: query });
  });

  describe('through an account of their own', () => {
    beforeEach(() => connectThrough(OWN_ACCOUNT));

    it.each([
      [{ isEnabled: true }, { is_enabled: true }],
      [{ isEnabled: false }, { is_enabled: false }],
      [{ syncOutboundEnabled: true }, { sync_outbound_enabled: true }],
      [{ calendarName: 'Family' }, { calendar_name: 'Family' }],
    ])('lets a member send %j', async (body, values) => {
      const response = await patch({ id: CONNECTION_ID, ...body });

      expect(response.status).toBe(200);
      expect(write).toHaveBeenCalledWith(values);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('finds the connection by calendar and account', async () => {
      const response = await patch({
        authTokenId: OWN_ACCOUNT,
        calendarId: 'calendar-1',
        isEnabled: true,
        wsId: WS_ID,
      });

      expect(response.status).toBe(200);
      expect(write).toHaveBeenCalledWith({ is_enabled: true });
    });

    it('lets a member remove it', async () => {
      expect((await remove()).status).toBe(200);
      expect(write).toHaveBeenCalledWith({ deleted: true });
    });

    it('does not count an account of another workspace', async () => {
      accounts = [{ id: OWN_ACCOUNT, user_id: 'user-1', ws_id: OTHER_WS_ID }];

      const response = await patch({ id: CONNECTION_ID, isEnabled: true });

      expect(response.status).toBe(403);
      expect(write).not.toHaveBeenCalled();
    });

    it('answers 500 when the account lookup fails', async () => {
      accountError = { message: 'down' };

      expect((await patch({ id: CONNECTION_ID, isEnabled: true })).status).toBe(
        500
      );
      expect((await remove()).status).toBe(500);
      expect(write).not.toHaveBeenCalled();
    });
  });

  describe("through someone else's account", () => {
    beforeEach(() => connectThrough(OTHER_ACCOUNT));

    it.each([
      { isEnabled: true },
      { isEnabled: false },
      { calendarName: 'Renamed' },
    ])('refuses a member who sends %j', async (body) => {
      const response = await patch({ id: CONNECTION_ID, ...body });

      expect(response.status).toBe(403);
      expect(write).not.toHaveBeenCalled();
    });

    it('refuses a member who removes it', async () => {
      expect((await remove()).status).toBe(403);
      expect(write).not.toHaveBeenCalled();
    });

    it('lets someone with manage_calendar switch it off or remove it', async () => {
      allowManaging();

      expect(
        (await patch({ id: CONNECTION_ID, isEnabled: false })).status
      ).toBe(200);
      expect((await remove()).status).toBe(200);
      expect(write.mock.calls).toEqual([
        [{ is_enabled: false }],
        [{ deleted: true }],
      ]);
    });

    it('answers with what the person may see', async () => {
      allowManaging();

      const response = await patch({ id: CONNECTION_ID, isEnabled: false });

      expect((await response.json()).connection).toEqual({
        auth_token_id: null,
        calendar_id: 'calendar-1',
        calendar_name: 'Private name',
        id: CONNECTION_ID,
        name_hidden: false,
        owner: 'colleague',
        ws_id: WS_ID,
      });
    });

    it.each([
      { isEnabled: true },
      { calendarName: 'Renamed' },
      { syncInboundEnabled: true },
      { isEnabled: false, syncOutboundEnabled: true },
    ])('refuses %j even with manage_calendar', async (body) => {
      allowManaging();

      const byId = await patch({ id: CONNECTION_ID, ...body });
      const byCalendar = await patch({
        authTokenId: OTHER_ACCOUNT,
        calendarId: 'calendar-1',
        wsId: WS_ID,
        ...body,
      });

      expect(byId.status).toBe(403);
      expect(byCalendar.status).toBe(403);
      expect(write).not.toHaveBeenCalled();
    });

    it('uses the stored account, not the one in the request', async () => {
      const response = await patch({
        authTokenId: OWN_ACCOUNT,
        id: CONNECTION_ID,
        isEnabled: true,
      });

      expect(response.status).toBe(403);
      expect(write).not.toHaveBeenCalled();
    });

    it("does not take the connection's id for a calendar", async () => {
      await patch({
        authTokenId: OWN_ACCOUNT,
        calendarId: CONNECTION_ID,
        isEnabled: true,
        wsId: WS_ID,
      });

      expect(write).not.toHaveBeenCalled();
    });
  });

  describe('without an account', () => {
    beforeEach(() => connectThrough(null));

    it('refuses a member', async () => {
      expect((await patch({ id: CONNECTION_ID, isEnabled: true })).status).toBe(
        403
      );
      expect((await remove()).status).toBe(403);
      expect(write).not.toHaveBeenCalled();
    });

    it('lets someone with manage_calendar change and remove it', async () => {
      allowManaging();

      const response = await patch({
        calendarName: 'Team',
        id: CONNECTION_ID,
        isEnabled: true,
      });

      expect(response.status).toBe(200);
      expect((await remove()).status).toBe(200);
      expect(write).toHaveBeenCalledTimes(2);
    });

    it('answers 500 when the permission lookup fails', async () => {
      rpc.mockResolvedValue({ data: null, error: { message: 'down' } });

      expect((await remove()).status).toBe(500);
      expect(write).not.toHaveBeenCalled();
    });
  });
});
