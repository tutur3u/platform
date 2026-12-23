import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  data: vi.fn(),
  enforceRoot: vi.fn(),
  permissions: vi.fn(),
  session: vi.fn(),
  sessionClient: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mock.session,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mock.data,
  createClient: mock.sessionClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  enforceRootWorkspaceAdmin: mock.enforceRoot,
  getPermissions: mock.permissions,
  WorkspaceRedirectRequiredError: class extends Error {},
}));
vi.mock('next/navigation', () => ({
  notFound() {
    throw new Error('Not Found');
  },
  redirect: vi.fn(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: vi.fn(async () => (key: string) => key),
}));
vi.mock('@tuturuuu/ui/custom/feature-summary', () => ({ default: () => null }));
vi.mock('@tuturuuu/ui/separator', () => ({ Separator: () => null }));
vi.mock('@/components/custom-data-table', () => ({
  CustomDataTable: () => null,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./added-by-names', () => ({ withAddedByNames: vi.fn() }));
vi.mock('./columns', () => ({ getEmailBlacklistColumns: vi.fn() }));
vi.mock('./filters', () => ({ default: () => null }));
vi.mock('./form', () => ({ default: () => null }));
// The legacy page's dependency is mocked so the negative control reaches its entry point.
vi.mock('@tuturuuu/utils/user-helper', () => ({ getCurrentUser: vi.fn() }));

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import EmailBlacklistPage from './page';

const OTHER_WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  mock.enforceRoot.mockImplementation(async (wsId: string) => {
    if (wsId !== ROOT_WORKSPACE_ID)
      throw Object.assign(new Error('Redirect'), {
        name: 'WorkspaceRedirectRequiredError',
        redirectTo: `/${wsId}`,
      });
  });
});

/** Runs the page body that WorkspaceWrapper would run. */
async function renderBody(wsId = ROOT_WORKSPACE_ID) {
  const page = (await EmailBlacklistPage({
    params: Promise.resolve({ locale: 'en', wsId }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<{
    children: (args: { locale: string; wsId: string }) => Promise<unknown>;
  }>;
  return page.props.children({ locale: 'en', wsId });
}

function signIn(permission: string) {
  mock.session.mockResolvedValue({ id: 'viewer' });
  mock.permissions.mockResolvedValue({
    containsPermission: (id: string) => id === permission,
  });
}

it('refuses a missing Admin session before workspace permissions or data', async () => {
  mock.session.mockResolvedValue(null);
  await expect(
    EmailBlacklistPage({
      params: Promise.resolve({ locale: 'en', wsId: 'internal' }),
      searchParams: Promise.resolve({}),
    })
  ).rejects.toThrow('Not Found');
  expect(mock.session).toHaveBeenCalledExactlyOnceWith('admin');
  expect(mock.permissions).not.toHaveBeenCalled();
  expect(mock.data).not.toHaveBeenCalled();
});

it('refuses a member without view_infrastructure before reading data', async () => {
  signIn('manage_users');
  await expect(renderBody()).rejects.toThrow('Not Found');
  expect(mock.data).not.toHaveBeenCalled();
});

it("refuses another workspace's creator before reading data", async () => {
  mock.session.mockResolvedValue({ id: 'viewer' });
  mock.permissions.mockResolvedValue({ containsPermission: () => true });
  await expect(renderBody(OTHER_WORKSPACE_ID)).rejects.toThrow('Not Found');
  expect(mock.data).not.toHaveBeenCalled();
});

it('reads the blacklist with the server client after the permission check', async () => {
  signIn('view_infrastructure');
  const query: Record<string, ReturnType<typeof vi.fn>> = {
    from: vi.fn(() => query),
    order: vi.fn(() => query),
    range: vi.fn(async () => ({ count: 0, data: [], error: null })),
    select: vi.fn(() => query),
  };
  mock.data.mockResolvedValue(query);
  await renderBody();
  expect(mock.permissions).toHaveBeenCalledExactlyOnceWith({
    user: { id: 'viewer' },
    wsId: ROOT_WORKSPACE_ID,
  });
  expect(query.from).toHaveBeenCalledExactlyOnceWith('email_blacklist');
  expect(mock.sessionClient).not.toHaveBeenCalled();
});
