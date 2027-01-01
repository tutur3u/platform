import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSharedTask = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  hasSupportedSupabaseAuthCookie: () => false,
  hasWebAppSessionTokenFromRequest: () => false,
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  normalizeAuthRedirectPath: () => '/',
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSession: async () => null,
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  redirect: vi.fn(),
}));
vi.mock('@tuturuuu/start-bridge/request-context', () => ({
  bridgeRequest: () => ({
    request: new Request('https://tuturuuu.com/tasks/shared/task/code'),
  }),
}));
vi.mock('@tuturuuu/start-bridge/start/base-path', () => ({
  withAppBase: (path: string) => path,
}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  const query = {
    eq: () => query,
    select: () => query,
    single: async () => ({ data: null }),
  };
  return { createClient: async () => ({ from: () => query }) };
});
vi.mock('../app/api/v1/shared/tasks/[shareCode]/route', () => ({
  GET: getSharedTask,
}));
vi.mock('../constants/common', () => ({ TTR_URL: 'https://tuturuuu.com' }));
vi.mock('../lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'person' } }),
}));
vi.mock('../lib/tasks/public-task-board', () => ({
  loadPublicTaskBoard: vi.fn(),
}));

import { sharedTaskModel } from './public-page-model.server';

describe('sharedTaskModel', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [200, 'shared-task'],
    [403, 'shared-task-no-access'],
    [404, 'shared-task-missing'],
    [500, 'shared-task-missing'],
  ])('answers %i with %s', async (status, kind) => {
    getSharedTask.mockResolvedValue(Response.json({}, { status }));
    await expect(sharedTaskModel('code')).resolves.toMatchObject({ kind });
  });
});
