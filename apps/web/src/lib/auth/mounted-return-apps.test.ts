/// <reference types="vite/types/importMeta.d.ts" />
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformVerifyTokenNextPath } from '@/app/[locale]/(auth)/login/return-url-helpers';
import {
  buildTokenReturnUrl,
  mapConfiguredUrlToApp,
} from '@/app/api/v1/auth/cross-app-return/return-target';
import {
  INACTIVE_MOUNT_APPS,
  PROTECTED_PAGES,
  verifyTokenUrl,
} from './mounted-return-fixtures';

/**
 * Runs each app's own proxy and, where it can load here, its sign-in page. The
 * provider session, the account policy answer and the browser between two
 * redirects are simulated.
 */
const APEX = 'https://tuturuuu.com';
const current = vi.hoisted(() => ({ host: '' }));

vi.mock('@/constants/common', async (original) => {
  const web = await original<typeof import('@/constants/common')>();
  return {
    ...web,
    WEB_APP_URL: 'https://tuturuuu.com',
    get BASE_URL() {
      return current.host || web.BASE_URL;
    },
    get CHAT_APP_URL() {
      return current.host;
    },
  };
});
// This file only re-exports constants through the CMS `@/` alias.
vi.mock(
  '../../../../cms/src/lib/external-projects/constants',
  () =>
    import.meta
      .glob('../../../../cms/src/features/cms-studio/constants.ts')
      [
        '../../../../cms/src/features/cms-studio/constants.ts'
      ]?.() as Promise<object>
);
vi.mock('next/headers', async (original) => ({
  ...(await original<typeof import('next/headers')>()),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSession: async () => null,
  isRefreshRequested: () => false,
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: async () => ({
    claims: { aal: 'aal1', exp: 4_102_444_800, sub: 'user-1' },
    res: NextResponse.next(),
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/required-mfa-supabase-session', () => ({
  resolveVerifiedSupabaseMfa: async () => ({ status: 'required' }),
}));
vi.mock('@tuturuuu/utils/required-mfa-runtime', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/required-mfa-runtime')>()),
  enforceRequiredMfaRequest: async () => NextResponse.json({}, { status: 401 }),
}));

type App = (typeof INACTIVE_MOUNT_APPS)[number][0];
type ProxyModule = { proxy: (request: NextRequest) => Promise<Response> };
type PageModule = {
  default: (props: {
    searchParams: Promise<Record<string, string>>;
  }) => Promise<unknown>;
};

const PROXIES = import.meta.glob<ProxyModule>(
  '../../../../{ai,chat,cms,drive,forms,git,inventory,storefront,track,whiteboards,wiki}/src/proxy.ts'
);
const SIGN_IN_PAGES = import.meta.glob<PageModule>(
  '../../../../{chat,forms,git,inventory}/src/app/*/{login,*/login}/page.tsx'
);
const PUBLIC_URLS = import.meta.glob<Record<string, (path: string) => URL>>(
  '../../../../{ai,storefront}/src/lib/{ai,storefront}-public-url.ts'
);

function load<T>(modules: Record<string, () => Promise<T>>, app: App) {
  const path = Object.keys(modules).find((key) =>
    key.startsWith(`../../../../${app}/`)
  );
  return path ? modules[path]?.() : undefined;
}

/** Opens `page` in the app without following its redirect. */
async function open(
  app: App,
  page: string,
  basePath: string,
  headers: Record<string, string> = {}
) {
  const { proxy } = (await load(PROXIES, app)) ?? {};
  if (!proxy) throw new Error(`No proxy for ${app}`);
  const response = await proxy(
    new NextRequest(page, {
      headers: { 'sec-fetch-mode': 'navigate', ...headers },
      nextConfig: { basePath },
    })
  );
  return new URL(response.headers.get('location') ?? 'about:blank');
}

/**
 * The return address from the app's own sign-in page. The AI and Storefront
 * pages import through their app's `@/` alias, which does not resolve here, so
 * their last step is rebuilt around the app's own address builder.
 */
async function openSignInPage(app: App, next: string) {
  const page = await load(SIGN_IN_PAGES, app);
  if (page) {
    // The bridge's `redirect` throws a response, the stand-in above an error.
    const target = await page
      .default({ searchParams: Promise.resolve({ next }) })
      .then(
        () => null,
        (thrown: Error | Response) =>
          thrown instanceof Response
            ? thrown.headers.get('location')
            : thrown.message.match(/^redirect:(.*)$/u)?.[1]
      );
    expect(target).toBeTruthy();
    return new URL(target ?? '');
  }
  const builders = await load(PUBLIC_URLS, app);
  const createPublicUrl = Object.values(builders ?? {})[0];
  if (!createPublicUrl) throw new Error(`No sign-in page for ${app}`);
  const returnUrl = createPublicUrl('/verify-token');
  returnUrl.searchParams.set('nextUrl', next);
  const login = new URL('/login', APEX);
  login.searchParams.set('returnUrl', returnUrl.href);
  return login;
}

/** Follows a redirect to the app's own sign-in page, if there is one. */
async function throughSignInPage(app: App, base: string, location: URL) {
  if (location.origin + location.pathname === `${APEX}/login`) return location;
  const mounted = base.startsWith('/');
  expect(location.origin + location.pathname).toBe(
    `${mounted ? APEX : ''}${base}/login`
  );
  const render = () =>
    openSignInPage(app, location.searchParams.get('next') ?? '');
  return withBridgeRequest(
    { appBase: mounted ? base : '', request: new Request(location) },
    render
  );
}

/** The central login address and token target for a page on an app's host. */
function expectHostHandoff(login: URL, app: App, callback: string) {
  expect(login.origin + login.pathname).toBe(`${APEX}/login`);
  const returnUrl = login.searchParams.get('returnUrl') ?? '';
  expect(returnUrl).toBe(callback);
  const target = mapConfiguredUrlToApp(returnUrl);
  expect(target).toMatchObject({ requiresToken: true, targetApp: app });
  expect(target && buildTokenReturnUrl(target).href).toBe(returnUrl);
}

const SESSION = btoa(
  JSON.stringify({
    access_token: 'header.payload.signature',
    expires_at: 4_102_444_800,
    expires_in: 3600,
    refresh_token: 'refresh',
    token_type: 'bearer',
    user: { id: 'user-1' },
  })
).replace(/=+$/u, '');
const SIGNED_IN = { cookie: `sb-test-auth-token=base64-${SESSION}` };

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VITE_WIKI_NATIVE_PROFILE', 'production');
  for (const name of [
    'NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS',
    'NEXT_PUBLIC_TUTURUUU_SHARED_COOKIE_DOMAIN',
    'NEXT_PUBLIC_TUTURUUU_INTERNAL_APP_DOMAINS',
    'PORTLESS_URL',
    'WEB_APP_URL',
    'NEXT_PUBLIC_WEB_APP_URL',
    'NEXT_PUBLIC_APP_URL',
    'COOLIFY_URL',
    'COOLIFY_FQDN',
  ])
    vi.stubEnv(name, '');
  return () => {
    current.host = '';
    vi.unstubAllEnvs();
  };
});

describe.each(INACTIVE_MOUNT_APPS)('%s', (app, base, host) => {
  const path = PROTECTED_PAGES[app];
  const page = `${APEX}${base}${path}`;

  beforeEach(() => {
    current.host = host;
    vi.stubEnv('BASE_URL', host);
  });

  it('returns a signed-out person to the page on the shared origin', async () => {
    const login = await throughSignInPage(
      app,
      base,
      await open(app, page, base)
    );
    expect(login.origin + login.pathname).toBe(`${APEX}/login`);
    const returnUrl = login.searchParams.get('returnUrl') ?? '';
    expect(returnUrl).toBe(verifyTokenUrl(base, path));
    expect(getPlatformVerifyTokenNextPath(new URL(returnUrl))).toBe(page);
  });

  it('returns to the page after a second step on the shared origin', async () => {
    const login = await open(app, page, base, SIGNED_IN);
    expect(login.origin + login.pathname).toBe(`${APEX}/login`);
    expect(login.searchParams.get('mfa')).toBe('totp');
    const returnUrl = login.searchParams.get('returnUrl') ?? '';
    expect(returnUrl).toBe(verifyTokenUrl(base, path));
    expect(getPlatformVerifyTokenNextPath(new URL(returnUrl))).toBe(page);
  });

  it('hands a token to the page on its own host when signed out', async () => {
    const login = await throughSignInPage(
      app,
      host,
      await open(app, `${host}${path}`, '')
    );
    expect(login.searchParams.has('mfa')).toBe(false);
    expectHostHandoff(login, app, verifyTokenUrl(host, path));
  });

  it('asks for a second step from its own host and hands a token to the page', async () => {
    const login = await open(app, `${host}${path}`, '', SIGNED_IN);
    expect(login.searchParams.get('mfa')).toBe('totp');
    expectHostHandoff(login, app, verifyTokenUrl(host, path));
  });
});

it('opens the Storefront page from its shared-origin callback', async () => {
  const path = PROTECTED_PAGES.storefront;
  const target = await open(
    'storefront',
    verifyTokenUrl('/storefront', path),
    '/storefront',
    SIGNED_IN
  );
  expect(target.href).toBe(`${APEX}/storefront${path}`);
});
