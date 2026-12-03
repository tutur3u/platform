import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/utils/abuse-protection/edge', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/abuse-protection/edge')
  >()),
  isIPBlockedEdge: vi.fn().mockResolvedValue(null),
  recordMalformedAuthCookieEdge: vi.fn().mockResolvedValue(null),
  recordSuspiciousApiRequestEdge: vi.fn().mockResolvedValue(null),
}));

const SUPABASE_URL = 'https://abcdefghijklmnop.supabase.co';
const STORAGE_KEY = 'sb-abcdefghijklmnop-auth-token';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1';

function malformedCookieRequest(url: string) {
  return new NextRequest(url, {
    method: 'GET',
    headers: {
      accept: 'application/json',
      // A base cookie next to chunks is a malformed layout.
      cookie: `${STORAGE_KEY}=stale; ${STORAGE_KEY}.0=base64-part; ${STORAGE_KEY}.1=part`,
      'sec-fetch-mode': 'cors',
      'user-agent': IPHONE_CHROME,
    },
  });
}

function setCookieHeaders(response: Response) {
  return response.headers.getSetCookie();
}

describe('proxy malformed Supabase auth cookie clearing', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('expires the shared-domain session cookies a refused browser request carried', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      malformedCookieRequest(
        'https://tuturuuu.com/api/v1/auth/otp/settings?client=web'
      )
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('X-Proxy-Block-Reason')).toBe(
      'malformed-supabase-auth-cookie'
    );

    const headers = setCookieHeaders(response);
    for (const name of [STORAGE_KEY, `${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`]) {
      const clears = headers.filter((header) => header.startsWith(`${name}=;`));
      // Host-only clear, kept for cookies written without a domain.
      expect(
        clears.some((header) => !/;\s*domain=/iu.test(header))
      ).toBeTruthy();
      // Shared-domain clear: the session writers use Domain=.tuturuuu.com,
      // which a host-only expiry never removes.
      const shared = clears.find((header) =>
        /;\s*domain=\.tuturuuu\.com(?:;|$)/iu.test(header)
      );
      expect(shared).toBeDefined();
      expect(shared).toMatch(/;\s*path=\/(?:;|$)/iu);
      expect(shared).toMatch(/;\s*max-age=0(?:;|$)/iu);
      expect(shared).toMatch(/;\s*secure(?:;|$)/iu);
    }
  });

  it('only clears host-only cookies on a host without a shared domain', async () => {
    const { proxy } = await import('../proxy');
    const response = await proxy(
      malformedCookieRequest('http://localhost/api/v1/auth/otp/settings')
    );

    expect(response.status).toBe(401);
    const headers = setCookieHeaders(response);
    expect(
      headers.some((header) => header.startsWith(`${STORAGE_KEY}=;`))
    ).toBe(true);
    expect(headers.some((header) => /;\s*domain=/iu.test(header))).toBe(false);
  });
});
