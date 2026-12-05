import './required-mfa-test-fixture';
import { NextRequest } from 'next/server';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import { consumeVerifyTokenRequest } from './index';

vi.mock('@tuturuuu/supabase/next/proxy', () => ({ updateSession: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

const VERIFY_API_PATH = '/api/auth/verify-app-token';
const LOOPBACK_ORIGIN = 'http://127.0.0.1:7809';
const FIXTURE_COOKIE = 'fixture-cookie=present';
const hostileHeaders = {
  host: 'host.invalid:9443',
  'x-forwarded-host': 'forwarded.invalid:8443',
  'x-forwarded-proto': 'https',
};

function verifyRequest(origin: string, headers?: HeadersInit) {
  return new NextRequest(
    `${origin}/verify-token?token=fixture-token&nextUrl=%2Fpersonal`,
    { headers }
  );
}

describe('server-side verify-token POST origin', () => {
  const fetchMock = vi.fn();
  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_INTERNAL_ORIGIN', undefined);
    vi.stubEnv('TUTURUUU_E2E_LOCAL', undefined);
    fetchMock
      .mockReset()
      .mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function expectPost(
    request: NextRequest,
    expectedUrl: URL,
    redirect?: RequestRedirect
  ) {
    const response = await consumeVerifyTokenRequest(request, {
      fallbackPath: '/fallback',
    });

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(expectedUrl, {
      body: JSON.stringify({ token: 'fixture-token' }),
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        cookie: request.headers.get('cookie') ?? '',
      },
      method: 'POST',
      ...(redirect && { redirect }),
    });
    expect(fetchMock.mock.calls[0]?.[0].href).toBe(expectedUrl.href);
    return response;
  }

  it.each([
    {
      origin: 'https://tasks.tuturuuu.com',
      headers: { cookie: FIXTURE_COOKIE },
    },
    { origin: 'https://localhost:7809', headers: hostileHeaders },
    { origin: 'http://request.invalid:7809', headers: hostileHeaders },
  ])(
    'keeps the exact request URL base with the setting unset ($origin)',
    async ({ origin, headers }) => {
      const request = verifyRequest(origin, headers);

      await expectPost(request, new URL(VERIFY_API_PATH, request.url));
      expect(warn).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, '0', 'true'])(
    'ignores the origin without the exact opt-in (%s)',
    async (optIn) => {
      vi.stubEnv('AUTH_INTERNAL_ORIGIN', LOOPBACK_ORIGIN);
      vi.stubEnv('TUTURUUU_E2E_LOCAL', optIn);
      const request = verifyRequest('https://localhost:7809', hostileHeaders);

      await expectPost(request, new URL(VERIFY_API_PATH, request.url));
      expect(warn).not.toHaveBeenCalled();
    }
  );

  it('keeps the request URL base with just the opt-in', async () => {
    vi.stubEnv('TUTURUUU_E2E_LOCAL', '1');
    const request = verifyRequest('https://localhost:7809', hostileHeaders);

    await expectPost(request, new URL(VERIFY_API_PATH, request.url));
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([{ userAgent: 'Cloudflare-Workers' }, undefined])(
    'ignores both settings outside a recognized Node runtime (%j)',
    async (navigator) => {
      vi.stubEnv('TUTURUUU_E2E_LOCAL', '1');
      vi.stubEnv('AUTH_INTERNAL_ORIGIN', LOOPBACK_ORIGIN);
      vi.stubGlobal('navigator', navigator);
      const request = verifyRequest('https://localhost:7809', hostileHeaders);

      await expectPost(request, new URL(VERIFY_API_PATH, request.url));
      expect(warn).not.toHaveBeenCalled();
    }
  );

  it('posts to the configured loopback HTTP listener in production mode', async () => {
    vi.stubEnv('TUTURUUU_E2E_LOCAL', '1');
    vi.stubEnv('AUTH_INTERNAL_ORIGIN', LOOPBACK_ORIGIN);
    const request = verifyRequest('https://localhost:7809', {
      cookie: FIXTURE_COOKIE,
      'x-forwarded-host': 'tasks.tuturuuu.localhost:1355',
      'x-forwarded-proto': 'https',
    });

    await expectPost(
      request,
      new URL(VERIFY_API_PATH, LOOPBACK_ORIGIN),
      'manual'
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('uses the configured origin even with hostile Host and forwarded headers', async () => {
    vi.stubEnv('TUTURUUU_E2E_LOCAL', '1');
    vi.stubEnv('AUTH_INTERNAL_ORIGIN', 'http://[::1]:7809');
    const request = verifyRequest('https://host.invalid:9443', {
      ...hostileHeaders,
      cookie: FIXTURE_COOKIE,
    });

    await expectPost(
      request,
      new URL(VERIFY_API_PATH, 'http://[::1]:7809'),
      'manual'
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('rejects a loopback verifier redirect without forwarding the handoff or copying cookies', async () => {
    vi.stubEnv('TUTURUUU_E2E_LOCAL', '1');
    vi.stubEnv('AUTH_INTERNAL_ORIGIN', LOOPBACK_ORIGIN);
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { valid: true, appSessionCreated: true, userId: 'fixture-actor' },
        {
          status: 307,
          headers: {
            location: 'https://redirect.invalid/verify',
            'set-cookie': 'verifier-fixture=unexpected; Path=/; HttpOnly',
          },
        }
      )
    );
    const request = verifyRequest('https://tasks.tuturuuu.com', {
      cookie: FIXTURE_COOKIE,
    });

    const response = await expectPost(
      request,
      new URL(VERIFY_API_PATH, LOOPBACK_ORIGIN),
      'manual'
    );

    expect(response?.headers.get('location')).toBe(
      'https://tasks.tuturuuu.com/fallback'
    );
    expect(response?.headers.getSetCookie()).toEqual([]);
  });

  it.each([
    'https://evil.example',
    'http://10.0.0.5:7809',
    'http://localhost@evil.example',
    'garbage',
    '',
  ])(
    'falls back and warns without logging the invalid value %j',
    async (origin) => {
      vi.stubEnv('TUTURUUU_E2E_LOCAL', '1');
      vi.stubEnv('AUTH_INTERNAL_ORIGIN', origin);
      const request = verifyRequest('https://tasks.tuturuuu.com');

      await expectPost(request, new URL(VERIFY_API_PATH, request.url));
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        'Ignoring invalid AUTH_INTERNAL_ORIGIN'
      );
    }
  );
});
