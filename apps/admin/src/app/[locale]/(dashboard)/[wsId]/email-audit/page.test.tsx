import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  enforceRoot: vi.fn(),
  permissions: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mock.createAdminClient,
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
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./email-audit-table', () => ({ EmailAuditTable: () => null }));
vi.mock('./filters', () => ({ default: () => null }));

import EmailAuditPage from './page';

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

function allow(permission: string | null) {
  mock.permissions.mockResolvedValue({
    containsPermission: (id: string) =>
      permission === null || id === permission,
  });
}

/** Runs the page body that WorkspaceWrapper would run. */
async function renderBody(wsId: string) {
  const page = (await EmailAuditPage({
    params: Promise.resolve({ locale: 'en', wsId }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<{
    children: (args: { locale: string; wsId: string }) => Promise<unknown>;
  }>;
  return page.props.children({ locale: 'en', wsId });
}

describe('email audit page', () => {
  it("refuses another workspace's creator before reading data", async () => {
    allow(null);
    await expect(renderBody(OTHER_WORKSPACE_ID)).rejects.toThrow('Not Found');
    expect(mock.createAdminClient).not.toHaveBeenCalled();
  });

  it('refuses a root member without view_infrastructure', async () => {
    allow('manage_users');
    await expect(renderBody(ROOT_WORKSPACE_ID)).rejects.toThrow('Not Found');
    expect(mock.createAdminClient).not.toHaveBeenCalled();
  });

  it('reads after view_infrastructure is granted in the root workspace', async () => {
    allow('view_infrastructure');
    mock.createAdminClient.mockRejectedValue(new Error('data read'));
    await expect(renderBody(ROOT_WORKSPACE_ID)).rejects.toThrow('data read');
    expect(mock.permissions).toHaveBeenCalledExactlyOnceWith({
      wsId: ROOT_WORKSPACE_ID,
    });
  });
});
