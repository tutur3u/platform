import {
  type MountIsolationConfig,
  scopeMountedResponseCookies,
} from '@tuturuuu/start-bridge/mount-isolation';
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import {
  type BridgeAppConfig,
  defineBridgeAppConfig,
} from '@tuturuuu/start-bridge/start/app-config';
import { isMountedLogoutPath } from '@tuturuuu/start-bridge/start/mounted-session-guard';

type StorefrontApiEnvironment = {
  INTERNAL_WEB_API_ORIGIN?: string;
  INVENTORY_APP_URL?: string;
  NEXT_PUBLIC_INVENTORY_APP_URL?: string;
};

type ApiOrigin = NonNullable<
  BridgeAppConfig<StorefrontApiEnvironment>['apiOrigin']
>;

const metaEnv = (
  import.meta as {
    env?: {
      DEV?: boolean;
      MODE?: string;
      VITE_STOREFRONT_NATIVE_PROFILE?: string;
    };
  }
).env;

const profile =
  metaEnv?.VITE_STOREFRONT_NATIVE_PROFILE ??
  process.env.VITE_STOREFRONT_NATIVE_PROFILE;

const isLocalViteDev =
  metaEnv?.DEV === true &&
  metaEnv?.MODE === 'development' &&
  process.env.NODE_ENV === 'development' &&
  profile !== 'production';

/** Cookies Storefront owns when mounted at tuturuuu.com/storefront. */
export const STOREFRONT_MOUNT_ISOLATION: MountIsolationConfig = {
  ownedCookies: ['NEXT_LOCALE'],
};

const ALIAS_REDIRECT_HOSTS = new Set([
  'storefront.tuturuuu.com',
  'stores.tuturuuu.com',
  'storefronts.tuturuuu.com',
]);

/**
 * Machine paths that legacy alias hosts must never redirect under the strict document-navigation policy.
 * Matches `apps/gateway/src/subdomain-redirect.ts` (`MACHINE_PATH_PREFIXES`
 * plus `/sitemap.xml` and `/favicon.ico`) and covers localized `/en`/`/vi`
 * variants as well as any declared `publicAssets` file.
 */
export const ALIAS_MACHINE_PATH_PREFIXES = [
  '/api',
  '/assets',
  '/.well-known',
  '/_fn',
  '/_serverFn',
  '/_next',
  '/_rum',
  '/auth',
  '/verify-token',
  '/apple-app-site-association',
  '/media',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico',
  '/serwist',
  '/offline.html',
  '/site.webmanifest',
] as const;

export function isAliasMachinePath(
  pathname: string,
  publicAssets?: ReadonlySet<string>
): boolean {
  const normalized = pathname.replace(/\/{2,}/gu, '/');
  const unlocalized = normalized.replace(/^\/(?:en|vi)(?=\/|$)/iu, '') || '/';
  const lower = unlocalized.toLowerCase();
  if (
    ALIAS_MACHINE_PATH_PREFIXES.some((prefix) => {
      const target = prefix.toLowerCase();
      return lower === target || lower.startsWith(`${target}/`);
    })
  ) {
    return true;
  }
  if (publicAssets) {
    for (const asset of publicAssets) {
      const target = asset.toLowerCase();
      if (lower === target || lower.startsWith(`${target}/`)) return true;
    }
  }
  return false;
}

/** Only GET/HEAD document requests may redirect from legacy alias hosts. */
export function isAliasRedirectEligible(
  request: Request,
  pathname: string,
  publicAssets?: ReadonlySet<string>
): boolean {
  return (
    (request.method === 'GET' || request.method === 'HEAD') &&
    !isAliasMachinePath(pathname, publicAssets)
  );
}

export const selectStorefrontApiOrigin: ApiOrigin = (
  _request,
  { env, path }
) => {
  if (!path.startsWith('/api/v1/inventory/')) return undefined;
  const origin = env.INVENTORY_APP_URL ?? env.NEXT_PUBLIC_INVENTORY_APP_URL;
  if (!origin) throw new Error('Storefront requires INVENTORY_APP_URL');
  return origin;
};

export default defineBridgeAppConfig<StorefrontApiEnvironment>({
  apiOrigin: selectStorefrontApiOrigin,
  mounts: {
    // Non-production builds also answer the loopback E2E host
    // (cloudflare/e2e-serve.mjs); the production artifact never does. Local
    // Vite dev additionally accepts the portless host.
    rootHosts: [
      'store.tuturuuu.com',
      'storefront.tutur3u.com',
      ...(profile === 'production' ? [] : ['localhost:7822', '127.0.0.1:7822']),
      ...(isLocalViteDev
        ? [
            'storefront.tuturuuu.localhost:1355',
            'storefront.tuturuuu.localhost',
          ]
        : []),
    ],
    mountHosts: profile === 'production' ? ['tuturuuu.com'] : [],
    // Built-in `mounts.isolation` would strip the proxy-minted bearer token
    // from signed-in Inventory API calls (INVENTORY_APP_URL is not the central
    // origin). Instead, Storefront enforces cookie isolation in both
    // directions: proxy.ts isolates mounted request cookies and strips Cookie
    // (plus client-supplied Authorization) on Inventory forwards while keeping
    // the proxy-minted bearer, and wrapResponse scopes/strips mounted
    // Set-Cookie headers via scopeMountedResponseCookies.
    unknownHost: 'reject',
  },
  wrapResponse(response, { request, mounts, publicAssets }) {
    const url = new URL(request.url);
    const destination = new URL('https://store.tuturuuu.com');
    destination.pathname = url.pathname;
    destination.search = url.search;
    let result =
      ALIAS_REDIRECT_HOSTS.has(url.hostname) &&
      isAliasRedirectEligible(request, url.pathname, publicAssets)
        ? new Response(null, {
            status: 307,
            headers: { Location: destination.href },
          })
        : new Response(response.body, response);
    result.headers.set('X-Robots-Tag', 'noindex, nofollow');
    const mount =
      mounts && resolveAppBase(url, { ...mounts, app: 'storefront' });
    const path = url.pathname.slice(mount?.basePath.length ?? 0);
    if (mount?.mode === 'mounted') {
      result = scopeMountedResponseCookies(
        result,
        mount.basePath,
        STOREFRONT_MOUNT_ISOLATION,
        isMountedLogoutPath(path)
      );
    }
    const sandboxedWebgl =
      /^\/api\/v1\/workspaces\/[^/]+\/external-projects\/assets\/[^/]+\/webgl(?:\/|$)/u.test(
        path
      );
    if (sandboxedWebgl) {
      result.headers.delete('X-Frame-Options');
    } else {
      const csp = result.headers.get('Content-Security-Policy');
      const directives =
        csp
          ?.split(';')
          .map((directive) => directive.trim())
          .filter(
            (directive) =>
              directive.trim() &&
              !/^frame-ancestors(?:\s|$)/iu.test(directive.trim())
          ) ?? [];
      result.headers.set(
        'Content-Security-Policy',
        [...directives, "frame-ancestors 'none'"].join('; ')
      );
      result.headers.set('X-Frame-Options', 'DENY');
    }
    result.headers.set('X-Content-Type-Options', 'nosniff');
    result.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    const isAsset =
      (request.method === 'GET' || request.method === 'HEAD') &&
      (path.startsWith('/assets/') || path === '/robots.txt');
    if (!isAsset) {
      result.headers.set('Cache-Control', 'private, no-store');
      const vary = result.headers.get('Vary');
      if (
        !vary
          ?.split(',')
          .some((value) => value.trim().toLowerCase() === 'cookie')
      ) {
        result.headers.set('Vary', vary ? `${vary}, Cookie` : 'Cookie');
      }
    }
    return result;
  },
});
