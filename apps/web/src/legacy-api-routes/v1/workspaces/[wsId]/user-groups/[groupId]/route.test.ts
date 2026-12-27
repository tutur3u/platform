import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPermissionsMock = vi.fn();
const resolveUserGroupRouteWorkspaceIdMock = vi.fn();

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof getPermissionsMock>) =>
    getPermissionsMock(...args),
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  resolveRequestActorAuthUid: vi.fn(),
  resolveUserGroupRouteWorkspaceId: (
    ...args: Parameters<typeof resolveUserGroupRouteWorkspaceIdMock>
  ) => resolveUserGroupRouteWorkspaceIdMock(...args),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/revalidate', () => ({
  revalidateUserGroupCache: vi.fn(),
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/session-schedule', () => ({
  listUserGroupSessionDates: vi.fn(),
}));

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { PUT } from './route';

describe('workspace user group route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveUserGroupRouteWorkspaceIdMock.mockResolvedValue('ws-1');
    getPermissionsMock.mockResolvedValue({
      withoutPermission: (permission: string) =>
        permission !== 'update_user_groups',
    });
  });

  it('rejects legacy sessions payloads', async () => {
    const response = await PUT(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/user-groups/group-1',
        {
          body: JSON.stringify({ sessions: ['2026-01-12'] }),
          method: 'PUT',
        }
      ),
      {
        params: Promise.resolve({
          groupId: 'group-1',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message:
        'Legacy sessions payloads are no longer accepted. Use the user group sessions API.',
    });
  });
});

describe('class date updates', () => {
  // The web form saved 1 July to 1 August in Vietnam.
  const saved = {
    starting_date: '2026-06-30T17:00:00+00:00',
    ending_date: '2026-07-31T17:00:00+00:00',
    workspace: { timezone: 'auto' },
  };
  const phone = { authorization: 'Bearer phone-token' };
  // An older app shows the UTC days and sends both on every save.
  const untouched = {
    starting_date: '2026-06-30T00:00:00.000Z',
    ending_date: '2026-07-31T00:00:00.000Z',
  };
  const rpc = vi.fn();

  async function save(body: object, headers: Record<string, string> = phone) {
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({ data: saved, error: null }),
    };
    for (const method of ['select', 'eq']) query[method] = () => query;
    rpc.mockResolvedValue({ data: { id: 'group-1' }, error: null });
    vi.mocked(createAdminClient).mockResolvedValue({
      from: () => query,
      schema: () => ({ rpc }),
    } as never);
    const response = await PUT(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/user-groups/group-1',
        { body: JSON.stringify(body), headers, method: 'PUT' }
      ),
      { params: Promise.resolve({ groupId: 'group-1', wsId: 'ws-1' }) }
    );
    return { payload: rpc.mock.calls[0]?.[1].p_payload, response };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resolveUserGroupRouteWorkspaceIdMock.mockResolvedValue('ws-1');
    getPermissionsMock.mockResolvedValue({ withoutPermission: () => false });
  });

  it('saves schedule calendar days without shifting the Vietnam date', async () => {
    const { payload, response } = await save(
      { starting_date: '2028-02-29', ending_date: '2028-02-29' },
      { cookie: 'session=1' }
    );
    expect(response.status).toBe(200);
    expect(payload).toEqual({
      starting_date: '2028-02-29T00:00:00.000Z',
      ending_date: '2028-02-29T00:00:00.000Z',
    });
  });

  it.each([
    { starting_date: '0000-01-01' },
    { ending_date: '0000-01-01T00:00:00.000Z' },
    { starting_date: '2027-02-29' },
    { ending_date: '2028-02-30' },
    { starting_date: '2028-03-01', ending_date: '2028-02-29' },
  ])('rejects invalid schedule dates %j', async (dates) => {
    const { response } = await save(dates, {});
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('keeps the saved dates when an older app only renames the class', async () => {
    const { payload, response } = await save({ name: 'New', ...untouched });
    expect(response.status).toBe(200);
    expect(payload).toEqual({ name: 'New' });
  });

  it('saves the one date an older app changed', async () => {
    const ending_date = '2026-08-15T00:00:00.000Z';
    const { payload } = await save({ ...untouched, name: 'A', ending_date });
    expect(payload).toEqual({ name: 'A', ending_date });
  });

  it('refuses an end that falls before the start it leaves alone', async () => {
    const { response } = await save({
      ...untouched,
      ending_date: '2026-06-30T00:00:00.000Z',
    });
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['a newer app', { changed_dates_only: true }, phone],
    ['the web', {}, { ...phone, cookie: 'session=1' }],
  ])(
    'saves the day before when it comes from %s',
    async (_, extra, headers) => {
      const { starting_date } = untouched;
      const { payload } = await save({ starting_date, ...extra }, headers);
      expect(payload).toEqual({ starting_date });
    }
  );
});
