import { beforeEach, describe, expect, it, vi } from 'vitest';

const { withSessionAuthMock } = vi.hoisted(() => ({
  withSessionAuthMock: vi.fn((handler: unknown, _options?: unknown) => handler),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (handler: unknown, options?: unknown) =>
    withSessionAuthMock(handler, options),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/profile-upload-budget', () => ({
  reserveProfileUploadBudget: vi.fn(),
  ProfileUploadError: class extends Error {},
}));

describe('current user avatar upload URL route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('allows profile-write app sessions without broadening storage access', async () => {
    await import('@/app/api/v1/users/me/avatar/upload-url/route');

    expect(withSessionAuthMock).toHaveBeenCalledTimes(1);
    expect(withSessionAuthMock.mock.calls[0]?.[1]).toEqual({
      allowAppSessionAuth: [
        {
          targetApp: [
            'ai',
            'calendar',
            'chat',
            'cms',
            'contacts',
            'docs-app',
            'drive',
            'finance',
            'forms',
            'hive',
            'infra',
            'inventory',
            'lettin',
            'learn',
            'mail',
            'meet',
            'mind',
            'mira',
            'nova',
            'pay',
            'rewise',
            'storefront',
            'tasks',
            'teach',
            'track',
            'whiteboards',
            'wiki',
            'slides',
            'sheets',
            'workspace',
            'platform',
          ],
        },
        { requiredScope: 'users:profile:write' },
      ],
      rateLimit: { windowMs: 60000, maxRequests: 10 },
      skipAppSessionStepUpChallenge: true,
    });
  });
});
