import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('./gate', async (importOriginal) => ({
  carriesClientCredential: (await importOriginal<typeof import('./gate')>())
    .carriesClientCredential,
  recordGranteeWriteRefusal: mocks.recordRefusal,
}));
vi.mock('./store', () => ({
  loadActiveAdminAccessGrants: vi.fn(),
  recordAdminAccessEvent: vi.fn(),
}));

import {
  handleCanaryAccess,
  handleCanaryRecord,
  handleCanaryInstalls,
} from '../canary-access';
import { createAppSessionToken } from '@tuturuuu/auth/app-session';
import {
  authorizeAdminAccessChange,
  authorizeAdminAccessManager,
} from './manager';

const URL_ = 'https://tuturuuu.com/admin/api/v1/infrastructure/admin-access';
const request = (
  authorization?: string,
  origin: string | null = 'https://tuturuuu.com'
) =>
  new Request(URL_, {
    headers: {
      ...(authorization ? { authorization } : {}),
      ...(origin ? { origin } : {}),
    },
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

  it.each([
    ['another subdomain', 'https://forms.tuturuuu.com'],
    ['another site', 'https://example.com'],
    ['an opaque origin', 'null'],
    ['no origin', null],
  ])('refuses a manager request from %s', async (_name, origin) => {
    mocks.authorize.mockResolvedValue({ ok: true });
    const access = await authorizeAdminAccessChange(request(undefined, origin));
    expect(access.ok).toBe(false);
    if (!access.ok) expect(access.response.status).toBe(403);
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

describe('authorizeAdminAccessManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv(
      'TUTURUUU_APP_COORDINATION_SECRET',
      'synthetic-admin-access-manager-fixture'
    );
    mocks.authorize.mockResolvedValue({ ok: true });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['a workspace API key', 'Bearer ttr_dummy'],
    ['a forged app session', 'Bearer ttr_app_forged'],
    ['a provider token', 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.signature'],
    ['Basic credentials', 'Basic dXNlcjpwYXNz'],
    ['an empty header', ''],
  ])('refuses %s before reading the session', async (_name, authorization) => {
    const req = new Request(URL_, { headers: { authorization } });
    const access = await authorizeAdminAccessManager(req);
    expect(access.ok).toBe(false);
    if (!access.ok) expect(access.response.status).toBe(401);
    expect(mocks.authorize).not.toHaveBeenCalled();
  });

  it('refuses a client credential on grant changes without auditing', async () => {
    const access = await authorizeAdminAccessChange(
      request('Bearer ttr_dummy')
    );
    expect(access.ok).toBe(false);
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.recordRefusal).not.toHaveBeenCalled();
  });

  it('checks the origin when the proxy forwards a signed session', async () => {
    const { token } = createAppSessionToken(
      { expiresInSeconds: 300, targetApp: 'infra', userId: 'root-1' },
      { secret: 'synthetic-admin-access-manager-fixture' }
    );
    const bearer = `Bearer ${token}`;
    expect(await authorizeAdminAccessChange(request(bearer))).toEqual({
      ok: true,
    });
    const access = await authorizeAdminAccessChange(
      request(bearer, 'https://forms.tuturuuu.com')
    );
    expect(access.ok).toBe(false);
  });

  it('accepts the signed Admin session the proxy forwards', async () => {
    const { token } = createAppSessionToken(
      { expiresInSeconds: 300, targetApp: 'infra', userId: 'root-1' },
      { secret: 'synthetic-admin-access-manager-fixture' }
    );
    expect(
      await authorizeAdminAccessManager(request(`Bearer ${token}`))
    ).toEqual({ ok: true });
    expect(mocks.authorize).toHaveBeenCalledWith('admin', true);
  });
});

describe('Canary manager boundaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', 'true');
    vi.stubEnv(
      'TUTURUUU_APP_COORDINATION_SECRET',
      'synthetic-admin-access-manager-fixture'
    );
  });
  afterEach(() => vi.unstubAllEnvs());
  const url = 'https://tuturuuu.com/admin/api/v1/infrastructure/canary-access';
  it.each([
    ['signed out', 401],
    ['ordinary member', 403],
    ['non-root staff', 403],
    ['another app', 401],
  ] as const)(
    'refuses %s across all Admin operations',
    async (kind, status) => {
      const { token } = createAppSessionToken(
        { expiresInSeconds: 300, targetApp: 'tasks', userId: 'fixture' },
        { secret: 'synthetic-admin-access-manager-fixture' }
      );
      mocks.authorize.mockResolvedValue(denied(status));
      const headers = new Headers({ origin: 'https://tuturuuu.com' });
      if (kind === 'another app')
        headers.set('authorization', 'Bearer ' + token);
      for (const result of [
        handleCanaryAccess(new Request(url, { headers })),
        handleCanaryAccess(new Request(url, { headers, method: 'POST' })),
        handleCanaryRecord(new Request(url + '/record', { headers })),
        handleCanaryInstalls(new Request(url + '/installs', { headers })),
      ]) {
        const reply = await result;
        expect(reply.status).toBe(status);
        expect(reply.headers.get('cache-control')).toBe('private, no-store');
      }
      if (kind === 'another app')
        expect(mocks.authorize).not.toHaveBeenCalled();
      else expect(mocks.authorize).toHaveBeenCalledTimes(4);
    }
  );
  it('requires the same origin on a cookie change', async () => {
    mocks.authorize.mockResolvedValue({ ok: true });
    const response = await handleCanaryAccess(
      new Request(url, {
        method: 'POST',
        headers: { cookie: 'fixture=1', origin: 'https://forms.tuturuuu.com' },
      })
    );
    expect(response.status).toBe(403);
  });
});
