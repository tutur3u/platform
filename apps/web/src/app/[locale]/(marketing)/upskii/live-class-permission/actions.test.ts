import { beforeEach, describe, expect, it, vi } from 'vitest';

const LINK_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: 'user-1', email: 'teacher@example.com' };

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  canHost: vi.fn(),
  canLink: vi.fn(),
  findActiveByUser: vi.fn(),
  session: vi.fn(),
  setGrant: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
  createClient: async () => ({}),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.session,
}));
vi.mock('@tuturuuu/utils/meet-hosting', () => ({
  canVerifiedAccountHostMeeting: mocks.canHost,
}));
vi.mock('@/lib/integrations/upskii/access', () => ({
  canUserLinkUpskii: mocks.canLink,
}));
vi.mock('@/lib/integrations/upskii/link-service', () => ({
  auditLinkEvent: mocks.audit,
  isLinkId: (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
      value
    ),
}));
vi.mock('@/lib/integrations/upskii/link-store', () => ({
  createExternalAccountLinkStore: () => ({
    findActiveByUser: mocks.findActiveByUser,
  }),
}));
vi.mock('@/lib/integrations/upskii/live-class-store', () => ({
  liveClassStore: () => ({ setGrant: mocks.setGrant }),
}));

const { setUpskiiLiveClassPermission } = await import('./actions');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: USER });
  mocks.findActiveByUser.mockResolvedValue({
    id: LINK_ID,
    external_email: 'teacher@upskii.example',
  });
  mocks.canLink.mockResolvedValue(true);
  mocks.canHost.mockResolvedValue(true);
  mocks.setGrant.mockResolvedValue(undefined);
});

describe('setUpskiiLiveClassPermission', () => {
  it('grants consent for the caller’s own active link', async () => {
    await expect(setUpskiiLiveClassPermission(LINK_ID, true)).resolves.toEqual({
      status: 'updated',
      granted: true,
    });
    expect(mocks.setGrant).toHaveBeenCalledWith(LINK_ID, true);
    expect(mocks.audit).toHaveBeenCalledWith('meet-consent-granted', {
      linkId: LINK_ID,
      userId: USER.id,
    });
  });

  it('revokes without re-checking hosting entitlement', async () => {
    mocks.canHost.mockResolvedValue(false);
    await expect(setUpskiiLiveClassPermission(LINK_ID, false)).resolves.toEqual(
      { status: 'updated', granted: false }
    );
    expect(mocks.setGrant).toHaveBeenCalledWith(LINK_ID, false);
  });

  it.each([
    ['a malformed link id', 'not-a-uuid', true],
    ['a 36-character non-UUID', '-'.repeat(36), true],
    ['a non-boolean grant', LINK_ID, 'true'],
    ['FormData in place of the grant', LINK_ID, new FormData()],
  ])('refuses %s without touching consent', async (_, linkId, granted) => {
    await expect(
      setUpskiiLiveClassPermission(linkId, granted)
    ).resolves.toEqual({ status: 'stale' });
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.setGrant).not.toHaveBeenCalled();
  });

  it('refuses a signed-out caller', async () => {
    mocks.session.mockResolvedValue({ user: null });
    await expect(setUpskiiLiveClassPermission(LINK_ID, true)).resolves.toEqual({
      status: 'stale',
    });
    expect(mocks.setGrant).not.toHaveBeenCalled();
  });

  it('refuses a link id that is not the caller’s active link', async () => {
    mocks.findActiveByUser.mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      external_email: null,
    });
    await expect(setUpskiiLiveClassPermission(LINK_ID, true)).resolves.toEqual({
      status: 'stale',
    });
    expect(mocks.setGrant).not.toHaveBeenCalled();
  });

  it.each([
    ['link access', 'canLink'],
    ['Meet hosting', 'canHost'],
  ] as const)('refuses a grant without %s', async (_, check) => {
    mocks[check].mockResolvedValue(false);
    await expect(setUpskiiLiveClassPermission(LINK_ID, true)).resolves.toEqual({
      status: 'stale',
    });
    expect(mocks.setGrant).not.toHaveBeenCalled();
  });

  it('reports a store failure as a result instead of throwing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.setGrant.mockRejectedValue(
      new Error('Could not update Meet consent')
    );
    await expect(setUpskiiLiveClassPermission(LINK_ID, true)).resolves.toEqual({
      status: 'error',
    });
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      '[upskii-link] Meet consent update failed',
      expect.objectContaining({ linkId: LINK_ID, userId: USER.id })
    );
    error.mockRestore();
  });
});
