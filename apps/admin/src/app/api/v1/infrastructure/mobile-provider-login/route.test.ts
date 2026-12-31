import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  getUser: vi.fn(),
  rows: new Map<string, string>(),
  upsert: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getUser,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      expect(table).toBe('workspace_configs');
      const filters: Record<string, string> = {};
      const query = {
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        maybeSingle: async () => {
          const value = mocks.rows.get(`${filters.ws_id}/${filters.id}`);
          return { data: value === undefined ? null : { value }, error: null };
        },
        select: () => query,
        upsert: mocks.upsert,
      };
      return query;
    },
  }),
}));

import { GET, PUT } from './route';

const ROOT = '00000000-0000-0000-0000-000000000000';
const KEY = `${ROOT}/MOBILE_PROVIDER_LOGIN_ENABLED`;

function allow(permissions: string[], membershipType = 'MEMBER') {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (id: string) => permissions.includes(id),
    membershipType,
    permissions,
    withoutPermission: (id: string) => !permissions.includes(id),
  });
}

function put(body: unknown) {
  return PUT(
    new Request(
      'http://localhost/api/v1/infrastructure/mobile-provider-login',
      { body: JSON.stringify(body), method: 'PUT' }
    ) as NextRequest
  );
}

describe('mobile provider login switch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.rows.clear();
    mocks.getUser.mockResolvedValue({ id: 'user-1' });
    mocks.upsert.mockImplementation(
      async (row: { id: string; value: string; ws_id: string }) => {
        mocks.rows.set(`${row.ws_id}/${row.id}`, row.value);
        return { error: null };
      }
    );
    allow(['manage_workspace_roles']);
  });

  it.each([
    ['signed out', 401, () => mocks.getUser.mockResolvedValue(null)],
    ['without the right', 403, () => allow(['manage_workspace_settings'])],
    ['as a guest', 403, () => allow(['manage_workspace_roles'], 'GUEST')],
  ])('refuses to read or save %s', async (_name, status, arrange) => {
    arrange();

    expect((await GET()).status).toBe(status);
    expect((await put({ enabled: true })).status).toBe(status);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, false],
    ['false', false],
    ['nonsense', false],
    ['true', true],
    [' ON ', true],
    ['1', true],
    ['yes', true],
  ])('reads %j as %s', async (value, enabled) => {
    if (value !== undefined) mocks.rows.set(KEY, value);

    const response = await GET();

    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({
      checkedAt: expect.any(String),
      enabled,
    });
  });

  it.each([true, false])('saves only this setting as %s', async (enabled) => {
    mocks.rows.set(KEY, String(!enabled));

    const response = await put({ enabled });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ enabled });
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.upsert).toHaveBeenCalledWith(
      {
        id: 'MOBILE_PROVIDER_LOGIN_ENABLED',
        updated_at: expect.any(String),
        value: String(enabled),
        ws_id: ROOT,
      },
      { onConflict: 'ws_id,id' }
    );
  });

  it.each([
    null,
    {},
    { enabled: 'true' },
    { enabled: true, webOtpEnabled: false },
  ])('refuses the body %j', async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('reports a value that was not saved', async () => {
    mocks.upsert.mockResolvedValue({ error: null });

    expect((await put({ enabled: true })).status).toBe(409);
  });

  it('reports a failed save', async () => {
    mocks.upsert.mockResolvedValue({ error: new Error('no connection') });

    expect((await put({ enabled: true })).status).toBe(500);
  });
});
