import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ enforce: vi.fn(), admin: vi.fn() }));
vi.mock('../offline-download-guard', () => ({
  guardOfflineDownloadRequest: async () => null,
}));
vi.mock('../required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: (...args: unknown[]) => mocks.enforce(...args),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.admin(...args),
}));

async function guard(assuranceAuthority?: 'local' | 'web') {
  const { guardApiProxyRequest } = await import('../api-proxy-guard.js');
  return guardApiProxyRequest(
    new NextRequest('https://tools.test/api/v1/example', {
      headers: {
        authorization: 'Bearer synthetic-session',
        'x-tuturuuu-auth-assurance': 'allowed',
        'x-tuturuuu-verified-user': 'synthetic-user',
      },
    }),
    { prefixBase: 'proxy:tools:api', assuranceAuthority }
  );
}

describe('assurance authority', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.enforce.mockReset().mockResolvedValue(null);
    mocks.admin.mockReset();
  });

  it('verifies assurance locally by default', async () => {
    await guard();
    expect(mocks.enforce).toHaveBeenCalledTimes(1);
  });

  it('leaves assurance to Web and builds no admin client', async () => {
    await guard('web');
    expect(mocks.enforce).not.toHaveBeenCalled();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('keys no actor from caller-supplied identity headers under web', async () => {
    const { verifyProxyAssurance } = await import('../api-proxy-assurance.js');
    const result = await verifyProxyAssurance(
      new NextRequest('https://tools.test/api/v1/example', {
        headers: {
          authorization: 'Bearer synthetic-session',
          'x-tuturuuu-verified-user': 'forged-user',
          'x-tuturuuu-user-id': 'forged-user',
        },
      }),
      {
        prefixBase: 'proxy:tools:api',
        assuranceAuthority: 'web',
        useVerifiedBearerActor: true,
      },
      false
    );
    expect(result).toEqual({
      response: null,
      bearerActor: null,
      sessionActor: null,
      recheck: expect.any(Function),
    });
    expect(result.recheck()).toBeNull();
  });

  it('returns the local assurance rejection unchanged', async () => {
    const rejection = new Response(null, { status: 503 });
    mocks.enforce.mockResolvedValue(rejection);
    expect(await guard('local')).toBe(rejection);
  });
});
