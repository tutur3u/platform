import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authorize } from './access';
const f = vi.hoisted(() => ({
  actor: vi.fn(),
  lookup: vi.fn(),
  permissions: vi.fn(),
  claims: vi.fn(),
  lineage: vi.fn(),
}));
vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: f.actor,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => ({ auth: { admin: { getUserById: f.lookup } } }),
  createClient: () => ({ auth: { getClaims: f.claims } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: f.permissions,
}));
vi.mock('@tuturuuu/utils/required-mfa-lineage', () => ({
  bindCurrentMfaFactor: f.lineage,
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionClaimsFromRequest: () => null,
}));
const origin = 'https://infrastructure.tuturuuu.com';
const user = {
  id: 'actor',
  email: 'actor@tuturuuu.com',
  email_confirmed_at: '2026-01-01',
  identities: [{ provider: 'email' }],
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ADMIN_AI_PROVIDERS_ENABLED', 'true');
  f.actor.mockResolvedValue({ user: { id: user.id } });
  f.lookup.mockResolvedValue({ data: { user } });
  f.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: () => true,
  });
  f.claims.mockResolvedValue({ error: 'missing' });
});
afterEach(() => vi.unstubAllEnvs());
it('keeps the dormant endpoint closed before resolving identity', async () => {
  vi.stubEnv('ADMIN_AI_PROVIDERS_ENABLED', 'false');
  expect(await authorize(new Request(origin), false)).toHaveProperty(
    'status',
    404
  );
  expect(f.actor).not.toHaveBeenCalled();
});
it('denies a cross-origin mutation before resolving identity', async () => {
  const req = new Request(origin, {
    method: 'POST',
    headers: { origin: 'https://example.org' },
  });
  expect(await authorize(req, true)).toHaveProperty('status', 403);
  expect(f.actor).not.toHaveBeenCalled();
});
it('rejects a caller who lacks the root infrastructure permission', async () => {
  const perm = vi.fn(() => false);
  f.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: perm,
  });
  expect(await authorize(new Request(origin), false)).toHaveProperty(
    'status',
    403
  );
  expect(perm).toHaveBeenCalledWith('view_infrastructure');
});
it('rejects a nonstaff identity even with root permissions', async () => {
  f.lookup.mockResolvedValue({
    data: { user: { ...user, email: 'external@example.org' } },
  });
  expect(await authorize(new Request(origin), false)).toHaveProperty(
    'status',
    403
  );
  expect(f.permissions).not.toHaveBeenCalled();
});
it('requires a current MFA proof for writes by an authorized staff member', async () => {
  expect(
    await authorize(
      new Request(origin, { method: 'POST', headers: { origin } }),
      true
    )
  ).toHaveProperty('status', 403);
  expect(f.claims).toHaveBeenCalledOnce();
});
