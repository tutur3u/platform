import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  recordRefusal: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@/lib/infrastructure-admin-access', () => ({
  authorizeInfrastructureAdminRequest: mocks.authorize,
}));
vi.mock('./gate', () => ({
  recordGranteeWriteRefusal: mocks.recordRefusal,
}));

import { authorizeAdminAccessChange } from './manager';

const request = () =>
  new Request('https://tuturuuu.com/admin/api/v1/infrastructure/admin-access', {
    method: 'POST',
  });
const denied = (status: number) => ({
  ok: false as const,
  response: new Response(null, { status }),
});

describe('authorizeAdminAccessChange', () => {
  beforeEach(() => vi.clearAllMocks());

  it('requires a root MEMBER with admin', async () => {
    mocks.authorize.mockResolvedValue({ ok: true });
    expect(await authorizeAdminAccessChange(request())).toEqual({ ok: true });
    // The Admin session decides, never a client Authorization header.
    expect(mocks.authorize).toHaveBeenCalledWith('admin', true);
    expect(mocks.recordRefusal).not.toHaveBeenCalled();
  });

  it('records a refused grant change by a signed-in account', async () => {
    mocks.authorize.mockResolvedValue(denied(403));
    const req = request();
    const access = await authorizeAdminAccessChange(req);
    expect(access.ok).toBe(false);
    expect(mocks.recordRefusal).toHaveBeenCalledWith({
      path: '/admin/api/v1/infrastructure/admin-access',
      request: req,
      section: null,
    });
  });

  it('records nothing for a signed-out request', async () => {
    mocks.authorize.mockResolvedValue(denied(401));
    await authorizeAdminAccessChange(request());
    expect(mocks.recordRefusal).not.toHaveBeenCalled();
  });
});
