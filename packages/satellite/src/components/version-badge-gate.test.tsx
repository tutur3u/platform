import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  getAppSessionClaimsFromRequest: vi.fn(),
  getSupabaseSessionUser: vi.fn(),
  headers: vi.fn(),
}));

vi.mock('next/server', () => ({
  connection: mocks.connection,
}));

vi.mock('next/headers', () => ({
  headers: mocks.headers,
}));

vi.mock('@tuturuuu/auth/app-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionClaimsFromRequest: mocks.getAppSessionClaimsFromRequest,
}));

vi.mock('@tuturuuu/auth/supabase-session-user', () => ({
  getSupabaseSessionUser: mocks.getSupabaseSessionUser,
}));

vi.mock('@tuturuuu/utils/platform-release', () => ({
  getPlatformReleaseInfo: vi.fn(() => ({ version: 'test' })),
}));

vi.mock('@tuturuuu/ui/custom/version-badge', () => ({
  VersionBadge: vi.fn(() => null),
}));

import { SatelliteVersionBadge } from './version-badge-gate';

describe('SatelliteVersionBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.mockResolvedValue(undefined);
    mocks.headers.mockResolvedValue(new Headers());
    mocks.getAppSessionClaimsFromRequest.mockReturnValue(null);
    mocks.getSupabaseSessionUser.mockResolvedValue(null);
  });

  it('waits for a request before reading the session', async () => {
    mocks.getAppSessionClaimsFromRequest.mockReturnValue({
      email: 'member@tuturuuu.com',
      sub: 'user-1',
    });

    await SatelliteVersionBadge({ appName: 'Contacts' });

    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.connection.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getAppSessionClaimsFromRequest.mock.invocationCallOrder[0] ?? 0
    );
  });

  it('shows the badge from the app-session email without an Auth or profile read', async () => {
    mocks.getAppSessionClaimsFromRequest.mockReturnValue({
      email: 'Member@Tuturuuu.com',
      sub: 'user-1',
    });

    const badge = await SatelliteVersionBadge({
      appName: 'Slides',
      sessionApp: 'slides',
    });

    expect(badge).not.toBeNull();
    expect(mocks.getAppSessionClaimsFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      { targetApp: 'slides' }
    );
    expect(mocks.getSupabaseSessionUser).not.toHaveBeenCalled();
  });

  it('hides the badge for a non-staff app-session email', async () => {
    mocks.getAppSessionClaimsFromRequest.mockReturnValue({
      email: 'member@example.com',
      sub: 'user-1',
    });

    expect(await SatelliteVersionBadge({ appName: 'Slides' })).toBeNull();
  });

  it('hides the badge for an unconfirmed staff email', async () => {
    mocks.getSupabaseSessionUser.mockResolvedValue({
      email: 'member@tuturuuu.com',
      email_confirmed_at: null,
      id: 'user-1',
    });

    expect(await SatelliteVersionBadge({ appName: 'Slides' })).toBeNull();
  });

  it('shows the badge for a confirmed staff email from the Supabase session', async () => {
    mocks.getSupabaseSessionUser.mockResolvedValue({
      email: 'member@tuturuuu.com',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      id: 'user-1',
    });

    expect(await SatelliteVersionBadge({ appName: 'Slides' })).not.toBeNull();
  });
});
