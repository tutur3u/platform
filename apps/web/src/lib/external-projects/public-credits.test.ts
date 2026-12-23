import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPublicCreditsSwitch } from './public-credits';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), filters: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));

type Result = { data: unknown; error: unknown };

function database(binding: Result, project: Result) {
  mocks.admin.mockResolvedValue({
    from: (table: string) => {
      const query = {
        eq: (column: string, value: unknown) => {
          mocks.filters(table, column, value);
          return query;
        },
        maybeSingle: async () =>
          table === 'canonical_external_projects' ? project : binding,
        select: () => query,
      };
      return query;
    },
  });
}

const allowed = { containsPermission: () => true, membershipType: 'MEMBER' };
const binding = {
  data: { canonical_project_id: 'site-main', public_credits_enabled: false },
  error: null,
};
const project = { data: { id: 'site-main' }, error: null };

describe('readPublicCreditsSwitch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database(binding, project);
  });

  it('returns the state to a member who may publish', async () => {
    await expect(readPublicCreditsSwitch('ws-id', allowed)).resolves.toEqual({
      address:
        'https://tuturuuu.com/api/v1/workspaces/ws-id/external-projects/delivery/credits',
      initialEnabled: false,
      project: 'site-main',
    });
    expect(mocks.filters.mock.calls).toEqual([
      ['workspace_external_project_bindings', 'ws_id', 'ws-id'],
      ['workspace_external_project_bindings', 'is_enabled', true],
      ['canonical_external_projects', 'id', 'site-main'],
      ['canonical_external_projects', 'adapter', 'custom'],
      ['canonical_external_projects', 'is_active', true],
    ]);
  });

  it.each([
    { ...allowed, membershipType: 'GUEST' },
    { ...allowed, membershipType: null },
    { ...allowed, containsPermission: () => false },
  ])('reads nothing for anyone else', async (permissions) => {
    await expect(
      readPublicCreditsSwitch('ws-id', permissions)
    ).resolves.toBeNull();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('asks for the publish permission by name', async () => {
    const containsPermission = vi.fn(() => false);
    await readPublicCreditsSwitch('ws-id', { ...allowed, containsPermission });
    expect(containsPermission).toHaveBeenCalledExactlyOnceWith(
      'publish_external_projects'
    );
  });

  it.each([
    [{ data: null, error: null }, project],
    [{ data: binding.data, error: { message: 'down' } }, project],
    [binding, { data: null, error: null }],
    [binding, { data: project.data, error: { message: 'down' } }],
  ])('stays hidden without a readable custom site', async (first, second) => {
    database(first, second);
    await expect(readPublicCreditsSwitch('ws-id', allowed)).resolves.toBeNull();
  });
});
