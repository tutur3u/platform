import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import EasyPage from './page';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  permissions: vi.fn(),
  admin: vi.fn(),
  from: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));

function page(wsId = 'internal') {
  return EasyPage({ params: Promise.resolve({ wsId }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: 'actor' });
  mocks.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: () => true,
  });
  mocks.admin.mockResolvedValue({
    schema: (name: string) => {
      expect(name).toBe('private');
      return { from: mocks.from };
    },
  });
});

it.each([
  ['guest', 'GUEST', ['view_infrastructure', 'manage_workspace_roles']],
  ['viewer', 'MEMBER', ['view_infrastructure', 'manage_workspace_secrets']],
  ['no infrastructure access', 'MEMBER', ['manage_workspace_roles']],
] as const)(
  'refuses %s before reading partner data',
  async (_, membershipType, permissions) => {
    mocks.permissions.mockResolvedValue({
      membershipType,
      containsPermission: (id: string) => permissions.some((p) => p === id),
    });
    await expect(page()).rejects.toThrow('not-found');
    expect(mocks.from).not.toHaveBeenCalled();
  }
);

it('rejects non-root paths and signed-out requests', async () => {
  await expect(page('other')).rejects.toThrow('not-found');
  mocks.user.mockResolvedValue(null);
  await expect(page()).rejects.toThrow('not-found');
  expect(mocks.from).not.toHaveBeenCalled();
});

it('reads only EASY flags and a scoped head count, including zero', async () => {
  const count = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const rows = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn((_column: string, partner: string) => ({
      maybeSingle: async () => ({
        data:
          partner === 'easy'
            ? {
                ws_id: 'private-workspace-id',
                enabled: true,
                push_enabled: false,
              }
            : null,
      }),
    })),
  };
  mocks.from.mockImplementation((name: string) =>
    name === 'parent_portal_partners' ? rows : count
  );
  const html = renderToStaticMarkup(await page());
  expect(rows.eq.mock.calls).toEqual([
    ['partner', 'easy'],
    ['partner', 'easy-test'],
  ]);
  expect(rows.select).toHaveBeenCalledWith('ws_id, enabled, push_enabled');
  expect(mocks.from).toHaveBeenCalledWith('parent_portal_verifications');
  expect(count.select).toHaveBeenCalledWith('id', {
    count: 'exact',
    head: true,
  });
  expect(count.eq.mock.calls).toEqual([
    ['partner', 'easy'],
    ['ws_id', 'private-workspace-id'],
  ]);
  expect(count.is).toHaveBeenCalledWith('revoked_at', null);
  expect(html).toMatch(/production.*>on<.*>off<.*>0<.*test.*missing/s);
  expect(html).not.toContain('private-workspace-id');
});

it('keeps failed reads distinct from unconfigured partners', async () => {
  mocks.from.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({ error: { message: 'private failure' } })
      .mockResolvedValueOnce({ data: null }),
  });
  const html = renderToStaticMarkup(await page());
  expect(html).toMatch(/production.*role="alert".*test.*missing/s);
  expect(html).not.toContain('private failure');
});

it('never reports zero when a count is unavailable', async () => {
  mocks.from.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValue({
        data: { ws_id: 'fixture', enabled: false, push_enabled: true },
      }),
    is: vi.fn().mockResolvedValue({ count: null }),
  });
  const html = renderToStaticMarkup(await page());
  expect(html.match(/role="alert"/g)).toHaveLength(2);
  expect(html).not.toContain('>0<');
});
