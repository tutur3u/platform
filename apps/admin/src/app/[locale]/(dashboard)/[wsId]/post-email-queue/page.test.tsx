import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  enforceRoot: vi.fn(),
  permissions: vi.fn(),
  queue: vi.fn(),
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
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('@tuturuuu/ui/custom/feature-summary', () => ({ default: () => null }));
vi.mock('@/lib/post-email-queue/observability', () => ({
  getPostEmailQueueObservability: mock.queue,
  POST_EMAIL_QUEUE_DEFAULT_DRAIN_LIMIT: 1,
  POST_EMAIL_QUEUE_DEFAULT_SEND_LIMIT: 1,
}));
vi.mock('./trigger-form', () => ({ TriggerForm: () => null }));

import PostEmailQueuePage from './page';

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

function render(wsId: string) {
  return PostEmailQueuePage({
    params: Promise.resolve({ locale: 'en', wsId }),
  });
}

describe('post email queue page', () => {
  it("refuses another workspace's creator before reading data", async () => {
    allow(null);
    await expect(render(OTHER_WORKSPACE_ID)).rejects.toThrow('Not Found');
    expect(mock.createAdminClient).not.toHaveBeenCalled();
  });

  it('refuses a root member without view_infrastructure', async () => {
    allow('manage_users');
    await expect(render(ROOT_WORKSPACE_ID)).rejects.toThrow('Not Found');
    expect(mock.createAdminClient).not.toHaveBeenCalled();
  });

  it('reads after view_infrastructure is granted in the root workspace', async () => {
    allow('view_infrastructure');
    mock.queue.mockResolvedValue(null);
    await render(ROOT_WORKSPACE_ID);
    expect(mock.permissions).toHaveBeenCalledExactlyOnceWith({
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mock.queue).toHaveBeenCalledOnce();
  });
});
