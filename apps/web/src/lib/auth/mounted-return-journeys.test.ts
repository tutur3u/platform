import { createMountedAppAuth } from '@tuturuuu/auth/proxy';
import { getAppBasePath } from '@tuturuuu/utils/app-mounts';
import { getAppDomainByUrl } from '@tuturuuu/utils/internal-domains';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformVerifyTokenNextPath } from '@/app/[locale]/(auth)/login/return-url-helpers';
import { GET } from '@/app/api/auth/callback/route';
import {
  buildTokenReturnUrl,
  mapConfiguredUrlToApp,
} from '@/app/api/v1/auth/cross-app-return/return-target';
import { resolveMultiAccountAddRedirect } from './multi-account/routes';
import {
  INACTIVE_MOUNT_APPS,
  PROTECTED_PAGES,
  verifyTokenUrl,
} from './mounted-return-fixtures';
import { buildOAuthCallbackUrl } from './oauth-callback-url';

vi.mock('@/lib/auth/web-identity', () => ({
  trackWebIdentity: async () => (response: Response) => response,
}));
vi.mock('@/lib/auth/external-google-login', () => ({
  readGoogleLoginFlow: async () => null,
  recordGoogleLogin: vi.fn(),
}));
vi.mock('@/lib/app-coordination/external-apps', () => ({
  getExternalAppByReturnUrl: async () => null,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: async () => ({
    auth: { exchangeCodeForSession: async () => ({ data: {}, error: null }) },
  }),
}));

const APEX = 'https://tuturuuu.com';
/** Apps whose proxy completes the callback with `createMountedAppAuth`. */
const SHARED_STEP_APPS = INACTIVE_MOUNT_APPS.filter(
  ([app]) => app !== 'storefront'
);

type Session = 'signed-in' | 'MFA required';

/** Runs the shared mounted step with a given session; returns its redirect. */
async function openApp(app: string, url: string, session: Session) {
  const step = createMountedAppAuth(
    { targetApp: app },
    {
      consumeMountedSharedSession: (await import('@tuturuuu/auth/proxy'))
        .consumeMountedSharedSession,
      resolveMountedSharedSession: async (request) =>
        session === 'signed-in'
          ? {
              ok: true,
              claims: {} as never,
              refreshed: false,
              requestHeaders: request.headers,
              response: NextResponse.next(),
            }
          : { ok: false, error: session },
    }
  );
  const response = await step.auth(
    new NextRequest(url, {
      nextConfig: { basePath: getAppBasePath(app) ?? '' },
    })
  );
  return response.headers.get('location') ?? '';
}

async function returnFromProvider(returnUrl: string) {
  const callback = new URL(
    buildOAuthCallbackUrl({
      callbackOrigin: APEX,
      searchParams: new URLSearchParams({ returnUrl }),
    })
  );
  callback.searchParams.set('code', 'provider-code');
  const response = await GET(new NextRequest(callback));
  return response.headers.get('location') ?? '';
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_SHARED_COOKIE_DOMAIN', '');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_INTERNAL_APP_DOMAINS', '');
  for (const name of [
    'PORTLESS_URL',
    'BASE_URL',
    'WEB_APP_URL',
    'NEXT_PUBLIC_WEB_APP_URL',
    'NEXT_PUBLIC_APP_URL',
    'COOLIFY_URL',
    'COOLIFY_FQDN',
  ])
    vi.stubEnv(name, '');
  return () => vi.unstubAllEnvs();
});

it.each(INACTIVE_MOUNT_APPS)(
  '%s is registered at %s and %s',
  (app, base, host) => {
    expect(getAppBasePath(app)).toBe(base);
    expect(getAppDomainByUrl(host)).toMatchObject({
      kind: 'internal',
      name: app,
    });
  }
);

describe('a deep link on the shared origin', () => {
  it.each(INACTIVE_MOUNT_APPS)(
    '%s: a provider or a saved account returns to its own callback',
    async (app, base) => {
      const returnUrl = verifyTokenUrl(base, PROTECTED_PAGES[app]);
      expect(await returnFromProvider(returnUrl)).toBe(returnUrl);
      expect(
        resolveMultiAccountAddRedirect(returnUrl, {
          url: `${APEX}/add-account`,
        })
      ).toBe(returnUrl.slice(APEX.length));
    }
  );

  it.each(SHARED_STEP_APPS)(
    '%s: its callback opens the page, or asks for the second step first',
    async (app, base) => {
      const page = `${APEX}${base}${PROTECTED_PAGES[app]}`;
      const callback = verifyTokenUrl(base, PROTECTED_PAGES[app]);
      expect(await openApp(app, callback, 'signed-in')).toBe(page);

      const login = new URL(await openApp(app, callback, 'MFA required'));
      expect(login.pathname).toBe('/login');
      expect(login.searchParams.get('mfa')).toBe('totp');
      expect(
        getPlatformVerifyTokenNextPath(
          new URL(login.searchParams.get('returnUrl') ?? '')
        )
      ).toBe(page);
    }
  );

  it.each([
    '//evil.test',
    '/\\evil.test',
    '/%2f%2fevil.test',
    '/../admin',
    '/%2e%2e/admin',
  ])(
    'keeps a provider return with nextUrl %s inside the app',
    async (nextUrl) => {
      const location = await returnFromProvider(
        verifyTokenUrl('/forms', nextUrl)
      );
      expect(new URL(location).origin).toBe(APEX);
      expect(new URL(location).pathname).toBe('/forms/verify-token');
      const page = new URL(await openApp('forms', location, 'signed-in'));
      expect(page.origin).toBe(APEX);
      expect(page.pathname).toMatch(/^\/forms(?:\/(?!.*\.\.)|$)/u);
    }
  );
});

describe('a deep link on the app host', () => {
  it.each(INACTIVE_MOUNT_APPS)(
    '%s keeps its token handoff',
    async (app, _base, host) => {
      const returnUrl = verifyTokenUrl(host, PROTECTED_PAGES[app]);
      const login = new URL(await returnFromProvider(returnUrl));
      expect(login.origin + login.pathname).toBe(`${APEX}/login`);
      expect(login.searchParams.get('returnUrl')).toBe(returnUrl);

      const target = mapConfiguredUrlToApp(returnUrl);
      expect(target).toMatchObject({ requiresToken: true, targetApp: app });
      expect(target && buildTokenReturnUrl(target).href).toBe(returnUrl);
    }
  );

  it.each(['//evil.test', '/\\evil.test', 'https://evil.test/x'])(
    'never leaves the host for nextUrl %s',
    (nextUrl) => {
      const target = mapConfiguredUrlToApp(
        verifyTokenUrl('https://forms.tuturuuu.com', nextUrl)
      );
      expect(target && buildTokenReturnUrl(target).href).toBe(
        verifyTokenUrl('https://forms.tuturuuu.com', '/')
      );
    }
  );
});
