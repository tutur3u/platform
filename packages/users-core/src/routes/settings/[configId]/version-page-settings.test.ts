import { VERSION_PAGE_CONFIG_IDS } from '@tuturuuu/internal-api/workspace-configs';
import { beforeEach, expect, it, vi } from 'vitest';

const upsert = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: () => ({ upsert }) }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  // Everything is allowed.
  getUserGroupRoutePermissions: async () => ({
    containsPermission: () => true,
    withoutPermission: () => false,
  }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  resolveUserGroupRouteWorkspaceId: async () => 'resolved-workspace',
}));

import { PUT } from './route';

const save = (configId: string) =>
  PUT(
    new Request('https://contacts.example.invalid/api/settings', {
      body: JSON.stringify({ value: 'true' }),
      method: 'PUT',
    }),
    { params: Promise.resolve({ configId, wsId: 'workspace-alias' }) }
  );

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({ error: null });
});

it.each([...VERSION_PAGE_CONFIG_IDS])('does not save %s', async (id) => {
  const response = await save(id);

  expect(response?.status).toBe(403);
  await expect(response?.json()).resolves.toEqual({
    error: 'Only the Mobile versions page in Admin can change this setting',
  });
  expect(upsert).not.toHaveBeenCalled();
});

it('still saves other settings', async () => {
  expect((await save('ALLOW_BULK_REPORT_APPROVAL'))?.status).toBe(200);
  expect(upsert).toHaveBeenCalledOnce();
});
