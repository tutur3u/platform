import { createAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  canLink: vi.fn(async () => true),
  grantLiveClass: vi.fn(async () => 'granted'),
  linkAccess: vi.fn(),
  linkUpskiiAccount: vi.fn(),
  requireLiveExternalApp: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@/lib/integrations/upskii/rate-limit', () => ({
  admitAccountLinkRequest: vi.fn(async () => null),
  limitVerifiedAccountLinkRequest: vi.fn(async () => null),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({})),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (handler: unknown) => handler,
}));
vi.mock('@/lib/app-coordination/external-app-bearer', () => ({
  requireLiveExternalApp: mocks.requireLiveExternalApp,
}));
vi.mock('@/lib/integrations/upskii/access', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  canUserLinkUpskii: mocks.canLink,
  getUpskiiLinkAccess: mocks.linkAccess,
}));
vi.mock('@/lib/integrations/upskii/link-store', () => ({
  createExternalAccountLinkStore: () => ({}),
}));
vi.mock('@/lib/integrations/upskii/link-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  linkUpskiiAccount: mocks.linkUpskiiAccount,
}));

vi.mock('@/lib/integrations/upskii/live-class-link-grant', () => ({
  grantLiveClassOnLink: mocks.grantLiveClass,
}));

const { POST } = await import('./route');

const CONSENTED = ['upskii-link:write', 'meet:rooms:external-class:write'];

const USER_ID = '00000000-0000-4000-8000-00000000000a';
const BODY = {
  scopes: ['upskii:classes:read'],
  upskiiEmail: 'Learner@Upskii.test',
  upskiiUserId: 'u-1',
};

function bearer(targetApp: string, scopes: string[]) {
  return createAppCoordinationToken({
    email: 'staff@tuturuuu.com',
    scopes,
    targetApp,
    userId: USER_ID,
  }).token;
}

function request(token: string | null, body: unknown = BODY) {
  return new NextRequest(
    'https://tuturuuu.com/api/v1/integrations/upskii/link',
    {
      body: JSON.stringify(body),
      headers: token ? { authorization: `Bearer ${token}` } : {},
      method: 'POST',
    }
  );
}

describe('POST /api/v1/integrations/upskii/link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canLink.mockResolvedValue(true);
    mocks.linkAccess.mockResolvedValue({ allowed: true, reason: 'staff' });
    mocks.requireLiveExternalApp.mockResolvedValue({ ok: true });
    mocks.linkUpskiiAccount.mockResolvedValue({
      created: true,
      link: {
        id: '00000000-0000-4000-9000-000000000001',
        linked_at: '2026-11-24T00:00:00.000Z',
        scopes: ['upskii:classes:read'],
      },
      ok: true,
    });
  });

  it.each([
    ['no bearer', null],
    ['another app', bearer('other-app', ['upskii-link:write'])],
    [
      'a bearer without the link scope',
      bearer('upskii', ['users:profile:read']),
    ],
  ])('refuses %s', async (_label, token) => {
    const response = await POST(request(token));
    expect(response.status).toBe(401);
    expect(mocks.linkUpskiiAccount).not.toHaveBeenCalled();
  });

  it('refuses a bearer from a disabled or rotated app', async () => {
    mocks.requireLiveExternalApp.mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']))
    );
    expect(response.status).toBe(403);
    expect(mocks.linkUpskiiAccount).not.toHaveBeenCalled();
  });

  it('records only native mutation scopes carried by the scoped link bearer', async () => {
    const scopes = ['upskii:classes:read', 'upskii:meet:join'];
    const unscoped = await POST(
      request(bearer('upskii', ['upskii-link:write']), { ...BODY, scopes })
    );
    expect(unscoped.status).toBe(403);
    expect(mocks.linkUpskiiAccount).not.toHaveBeenCalled();

    const scoped = await POST(
      request(bearer('upskii', ['upskii-link:write', 'upskii:meet:join']), {
        ...BODY,
        scopes,
      })
    );
    expect(scoped.status).toBe(201);
    expect(mocks.linkUpskiiAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scopes })
    );
  });

  it('records the live-class Meet consent with the link in one write', async () => {
    const response = await POST(
      request(bearer('upskii', CONSENTED), {
        ...BODY,
        liveClass: true,
      })
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ liveClass: 'granted' });
    expect(mocks.grantLiveClass).toHaveBeenCalledWith(expect.anything(), {
      linkId: '00000000-0000-4000-9000-000000000001',
      userId: USER_ID,
    });
  });

  it('links without Meet consent unless the request names it', async () => {
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']))
    );
    expect(response.status).toBe(201);
    expect(await response.json()).not.toHaveProperty('liveClass');
    expect(mocks.grantLiveClass).not.toHaveBeenCalled();
  });

  it('records no Meet grant the confirmation did not show', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']), {
        ...BODY,
        liveClass: true,
      })
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      liveClass: 'consent-missing',
    });
    expect(mocks.grantLiveClass).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[upskii-link]', {
      event: 'meet-consent-refused',
      linkId: '00000000-0000-4000-9000-000000000001',
      provider: 'upskii',
      reason: 'consent_missing',
      userId: USER_ID,
    });
    warn.mockRestore();
  });

  it('keeps the link when the Meet consent cannot be recorded', async () => {
    mocks.grantLiveClass.mockResolvedValueOnce('unavailable');
    const response = await POST(
      request(bearer('upskii', CONSENTED), {
        ...BODY,
        liveClass: true,
      })
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ liveClass: 'unavailable' });
  });

  it.each([['a refused link', { allowed: false, reason: 'staff' }]])(
    'records no Meet consent for %s',
    async (_label, access) => {
      mocks.linkAccess.mockResolvedValueOnce(access);
      const response = await POST(
        request(bearer('upskii', CONSENTED), {
          ...BODY,
          liveClass: true,
        })
      );
      expect(response.status).toBe(403);
      expect(mocks.grantLiveClass).not.toHaveBeenCalled();
    }
  );

  it('refuses a non-boolean live-class request', async () => {
    const response = await POST(
      request(bearer('upskii', CONSENTED), {
        ...BODY,
        liveClass: 'yes',
      })
    );
    expect(response.status).toBe(400);
    expect(mocks.grantLiveClass).not.toHaveBeenCalled();
  });

  it('refuses scopes outside the read-only set', async () => {
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']), {
        ...BODY,
        scopes: ['upskii:classes:write'],
      })
    );
    expect(response.status).toBe(400);
  });

  it('keeps linking to verified staff during early access', async () => {
    mocks.linkAccess.mockResolvedValue({
      allowed: false,
      reason: 'early_access',
    });
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']))
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'EARLY_ACCESS_ONLY' });
    expect(mocks.linkUpskiiAccount).not.toHaveBeenCalled();
  });

  it('decides access on the Upskii email the link will store', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.linkAccess.mockResolvedValue({
      allowed: false,
      reason: 'qa_identity',
    });
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']))
    );
    expect(response.status).toBe(403);
    expect(mocks.linkAccess).toHaveBeenCalledWith(expect.anything(), USER_ID, {
      upskiiEmail: 'learner@upskii.test',
    });
    expect(mocks.linkUpskiiAccount).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      '[upskii-link]',
      expect.objectContaining({ reason: 'qa_identity' })
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('learner@upskii');
    warn.mockRestore();
  });

  it('answers a cross-account conflict with the side that is taken', async () => {
    mocks.linkUpskiiAccount.mockResolvedValue({
      code: 'LINK_CONFLICT',
      ok: false,
      side: 'upskii',
    });
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']))
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'LINK_CONFLICT',
      side: 'upskii',
    });
  });

  it('refuses a link bearer that was already used', async () => {
    mocks.linkUpskiiAccount.mockResolvedValue({
      code: 'LINK_BEARER_USED',
      ok: false,
    });
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']))
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'LINK_BEARER_USED' });
  });

  it('links the bearer user, never a user named in the body', async () => {
    const response = await POST(
      request(bearer('upskii', ['upskii-link:write']), {
        ...BODY,
        userId: '00000000-0000-4000-8000-00000000000b',
      })
    );
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mocks.linkUpskiiAccount).toHaveBeenCalledWith(expect.anything(), {
      bearerJti: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      scopes: ['upskii:classes:read'],
      upskiiEmail: 'learner@upskii.test',
      upskiiUserId: 'u-1',
      userId: USER_ID,
    });
  });
});
