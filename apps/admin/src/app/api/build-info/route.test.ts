import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookie: vi.fn(),
  admin: vi.fn(),
  permissions: vi.fn(),
  release: vi.fn(),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.cookie,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/platform-release', () => ({
  getPlatformReleaseInfo: mocks.release,
}));

import { GET } from './route';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.release.mockReturnValue({
    appName: 'infrastructure',
    version: 'fixture-version',
    commitHash: 'fixture-sha-full',
    shortCommitHash: 'fixture',
    commitMessage: 'fixture-message',
    builtAt: '2026-12-16T00:00:00.000Z',
    deploymentStamp: 'fixture-stamp',
    deploymentUrl: 'https://fixture.invalid',
    environment: 'production',
    refName: 'main',
  });
});

it('answers signed-out reads with only the commit and build time', async () => {
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store, max-age=0');
  expect(await response.json()).toEqual({
    appName: 'infrastructure',
    commitHash: 'fixture-sha-full',
    shortCommitHash: 'fixture',
    builtAt: '2026-12-16T00:00:00.000Z',
  });
  expect(mocks.release).toHaveBeenCalledWith('infrastructure');
});

it('never resolves a session, admin client or permissions', async () => {
  await GET();
  expect(mocks.cookie).not.toHaveBeenCalled();
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.permissions).not.toHaveBeenCalled();
});
