import './required-mfa-test-fixture';
import fc from 'fast-check';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeVerifyTokenRequest, createCentralizedAuthProxy } from './index';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  updateSession: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: (...args: Parameters<typeof mocks.updateSession>) =>
    mocks.updateSession(...args),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
  createClient: (...args: Parameters<typeof mocks.createClient>) =>
    mocks.createClient(...args),
}));

/** A request to an app mounted at `tuturuuu.com/tasks` (Next basePath). */
const mounted = (path: string) =>
  new NextRequest(`https://tuturuuu.com/tasks${path}`, {
    nextConfig: { basePath: '/tasks' },
  });

describe('auth proxy under a Next basePath', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.stubEnv('PORT', '');
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    mocks.updateSession.mockResolvedValue({
      claims: null,
      res: NextResponse.next(),
    });
    mocks.createClient.mockResolvedValue({
      auth: {
        mfa: {
          listFactors: vi.fn().mockResolvedValue({ data: { totp: [] } }),
        },
      },
    });
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn() });
  });

  it('returns unauthenticated users to the mounted verify-token page', async () => {
    const authProxy = createCentralizedAuthProxy({
      canonicalOrigins: ['https://tasks.tuturuuu.com'],
      skipApiRoutes: true,
      webAppUrl: 'https://tuturuuu.com',
    });

    const response = await authProxy(mounted('/en/personal/boards?view=list'));
    const location = new URL(response.headers.get('location') ?? '');

    expect(location.origin + location.pathname).toBe(
      'https://tuturuuu.com/login'
    );
    expect(location.searchParams.get('returnUrl')).toBe(
      'https://tuturuuu.com/tasks/verify-token?nextUrl=%2Fen%2Fpersonal%2Fboards%3Fview%3Dlist'
    );
  });

  it('redirects a tokenless verify-token request inside the mount', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await consumeVerifyTokenRequest(
      mounted('/verify-token?nextUrl=%2Fpersonal%3Fview%3Dweek')
    );

    expect(response?.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/personal?view=week'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves an app-relative destination and query under the request mount', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('en', 'vi'),
        fc.integer({ min: 1, max: 10_000 }),
        fc.string({ maxLength: 24 }),
        fc.boolean(),
        async (locale, item, query, alreadyMounted) => {
          const path = `/${locale}/personal/boards/${item}`;
          const search = new URLSearchParams({ query }).toString();
          const fullPath = `/tasks${path}`;
          const nextUrl = `${alreadyMounted ? fullPath : path}?${search}`;
          const response = await consumeVerifyTokenRequest(
            mounted(`/verify-token?${new URLSearchParams({ nextUrl })}`)
          );

          expect(response?.headers.get('location')).toBe(
            `https://tuturuuu.com${fullPath}?${search}`
          );
        }
      ),
      { seed: 20261203, numRuns: 48 }
    );
  });

  it('keeps unsafe nextUrl fallbacks inside the mount', async () => {
    const response = await consumeVerifyTokenRequest(
      mounted('/verify-token?nextUrl=https%3A%2F%2Fevil.test'),
      { fallbackPath: '/fallback' }
    );

    expect(response?.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/fallback'
    );
  });

  it('does not prefix a nextUrl that already carries the base', async () => {
    const response = await consumeVerifyTokenRequest(
      mounted('/verify-token?nextUrl=%2Ftasks%2Fpersonal')
    );

    expect(response?.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/personal'
    );
  });

  it('never redeems a handoff token on a mount: the shared session is the session', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await consumeVerifyTokenRequest(
      mounted('/verify-token?token=copy-token&nextUrl=%2Fpersonal')
    );

    // The mounted verify endpoint is refused (409 APP_SESSION_MOUNTED), so
    // the verifier never calls it and only forwards to the target.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response?.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/personal'
    );
  });
});
