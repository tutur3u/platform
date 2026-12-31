import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  adminMock,
  calendarListMock,
  fromMock,
  resolveSessionAuthContextMock,
  verifyWorkspaceMembershipTypeMock,
} = vi.hoisted(() => ({
  adminMock: vi.fn(),
  calendarListMock: vi.fn(),
  fromMock: vi.fn(),
  resolveSessionAuthContextMock: vi.fn(),
  verifyWorkspaceMembershipTypeMock: vi.fn(),
}));

vi.mock('@tuturuuu/google', () => ({
  google: {
    calendar: vi.fn(() => ({ calendarList: { list: calendarListMock } })),
  },
  OAuth2Client: vi.fn(function OAuth2Client(this: {
    setCredentials: () => void;
  }) {
    this.setCredentials = vi.fn();
  }),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: adminMock,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: verifyWorkspaceMembershipTypeMock,
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: resolveSessionAuthContextMock,
}));

import {
  notKnownPersonal,
  type WorkspaceKind,
  workspaceKindQuery,
} from '@/lib/calendar/test-fixtures/workspace-kinds';
import { POST } from './route';

function importRequest(wsId = 'workspace-1') {
  return new Request(
    'https://calendar.tuturuuu.com/api/v1/calendar/auth/import-calendars',
    { body: JSON.stringify({ wsId }), method: 'POST' }
  );
}

describe('Google Calendar import route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    resolveSessionAuthContextMock.mockResolvedValue({
      ok: true,
      supabase: { from: fromMock },
      user: { id: 'user-1' },
    });
  });

  it('rejects non-members before reading tokens or writing connections', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    const response = await POST(importRequest());

    expect(response.status).toBe(403);
    expect(verifyWorkspaceMembershipTypeMock).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', wsId: 'workspace-1' })
    );
    expect(fromMock).not.toHaveBeenCalled();
    expect(calendarListMock).not.toHaveBeenCalled();
  });

  it('fails closed when the membership lookup fails', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({
      ok: false,
      error: 'membership_lookup_failed',
    });

    const response = await POST(importRequest());

    expect(response.status).toBe(500);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("stores the caller's own Google account on every connection", async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    calendarListMock.mockResolvedValue({
      data: {
        items: [
          { id: 'known@example.test', summary: 'Known' },
          { id: 'new@example.test', selected: true, summary: 'New' },
        ],
      },
    });
    const accountFilters: Array<[string, unknown]> = [];
    const insert = vi.fn().mockResolvedValue({ error: null });
    fromMock.mockImplementation((table: string) => {
      const isAccounts = table === 'calendar_auth_tokens';
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: [], error: null }),
        select: () => query,
        single: async () => ({
          data: { access_token: 'a', id: 'account-1', refresh_token: 'r' },
          error: null,
        }),
      };
      query.eq = (column: string, value: unknown) => {
        if (isAccounts) accountFilters.push([column, value]);
        return query;
      };
      return query;
    });

    adminMock.mockResolvedValue({
      from: (table: string) => {
        const data =
          table === 'calendar_connections'
            ? [
                {
                  auth_token_id: 'account-1',
                  calendar_id: 'known@example.test',
                  calendar_name: 'Known',
                  id: 'connection-0',
                },
                {
                  auth_token_id: 'their-account',
                  calendar_id: 'colleague@example.test',
                  calendar_name: 'Private name',
                  id: 'connection-1',
                },
              ]
            : [{ id: 'account-1' }];
        const query = Object.assign(Promise.resolve({ data, error: null }), {
          eq: () => query,
          insert,
          order: () => query,
          select: () => query,
        });
        return query;
      },
      rpc: async () => ({ data: false, error: null }),
    });

    const response = await POST(importRequest());

    expect(response.status).toBe(200);
    expect(accountFilters).toEqual([
      ['user_id', 'user-1'],
      ['ws_id', 'workspace-1'],
      ['provider', 'google'],
      ['is_active', true],
    ]);
    const body = await response.json();
    expect(body).toMatchObject({ imported: 1, total: 2 });
    expect(JSON.stringify(body)).not.toMatch(
      /their-account|colleague@|Private name/
    );
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith([
      expect.objectContaining({
        auth_token_id: 'account-1',
        calendar_id: 'new@example.test',
        provider: 'google',
        ws_id: 'workspace-1',
      }),
    ]);
  });

  /** Imports one selected and one unselected calendar; returns what is saved. */
  async function importInto(workspace: WorkspaceKind) {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    calendarListMock.mockResolvedValue({
      data: {
        items: [
          { id: 'selected@example.test', selected: true },
          { id: 'unselected@example.test', selected: false },
        ],
      },
    });
    const insert = vi.fn().mockResolvedValue({ error: null });
    fromMock.mockImplementation((table: string) => {
      if (table === 'workspaces') return workspaceKindQuery(workspace);
      const query = Object.assign(Promise.resolve({ data: [], error: null }), {
        eq: () => query,
        select: () => query,
        single: async () => ({
          data: { access_token: 'a', id: 'account-1', refresh_token: 'r' },
          error: null,
        }),
      });
      return query;
    });

    adminMock.mockResolvedValue({
      from: () => {
        const query = Object.assign(
          Promise.resolve({ data: [], error: null }),
          {
            eq: () => query,
            insert,
            order: () => query,
            select: () => query,
          }
        );
        return query;
      },
      rpc: async () => ({ data: false, error: null }),
    });

    await POST(importRequest());
    expect(insert).toHaveBeenCalledTimes(1);
    return insert.mock.calls[0]?.[0].map(
      (row: { calendar_id: string; is_enabled: boolean }) => [
        row.calendar_id,
        row.is_enabled,
      ]
    );
  }

  it("follows Google's selection in a personal workspace", async () => {
    expect(await importInto('personal')).toEqual([
      ['selected@example.test', true],
      ['unselected@example.test', false],
    ]);
  });

  it.each(notKnownPersonal)(
    'saves new calendars switched off when the workspace is: %s',
    async (kind) => {
      expect(await importInto(kind)).toEqual([
        ['selected@example.test', false],
        ['unselected@example.test', false],
      ]);
    }
  );

  it('rejects unauthenticated requests', async () => {
    resolveSessionAuthContextMock.mockResolvedValue({ ok: false });

    const response = await POST(importRequest());

    expect(response.status).toBe(401);
    expect(verifyWorkspaceMembershipTypeMock).not.toHaveBeenCalled();
  });
});
