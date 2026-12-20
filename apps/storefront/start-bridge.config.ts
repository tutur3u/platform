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
import { isOneOriginDocumentNavigation } from '@tuturuuu/utils/one-origin-routing';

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
  process.env.NODE_ENV !== 'test' &&
  profile !== 'production';

const PINNED_PRODUCTION_INVENTORY_ORIGIN = 'https://inventory.tuturuuu.com';

/**
 * Resolves the single credentialed upstream origin for isolated apex mounts.
 * Under the production profile this is pinned to https://inventory.tuturuuu.com.
 */
export function resolveStorefrontCredentialedUpstream(
  env: Record<string, unknown>
): string | undefined {
  const origin =
    typeof env.INVENTORY_APP_URL === 'string' && env.INVENTORY_APP_URL
      ? env.INVENTORY_APP_URL
      : typeof env.NEXT_PUBLIC_INVENTORY_APP_URL === 'string' &&
          env.NEXT_PUBLIC_INVENTORY_APP_URL
        ? env.NEXT_PUBLIC_INVENTORY_APP_URL
        : undefined;
  if (
    profile === 'production' &&
    origin !== PINNED_PRODUCTION_INVENTORY_ORIGIN
  ) {
    throw new Error(
      `Production Storefront requires INVENTORY_APP_URL=${PINNED_PRODUCTION_INVENTORY_ORIGIN}`
    );
  }
  return origin;
}

/** Isolation policy Storefront enforces when mounted at tuturuuu.com/storefront. */
export const STOREFRONT_MOUNT_ISOLATION: MountIsolationConfig = {
  ownedCookies: ['NEXT_LOCALE'],
  credentialedUpstream: resolveStorefrontCredentialedUpstream,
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

const PREFETCH_TOKEN = /(?:^|[\s,;])(?:prefetch|prerender)(?:$|[\s,;])/iu;
const ENCODED_SEPARATOR_OR_NULL = /%2f|%5c|%00|\\/iu;
const RSC_OR_SERVERFN_HEADERS = [
  'rsc',
  'next-action',
  'next-router-prefetch',
  'next-router-state-tree',
  'x-tsr-serverfn',
  'x-start-server-fn',
] as const;

// Local stand-in matching the shared packages/utils contract coordinated with LE;
// swapped to the direct @tuturuuu/utils import once LE's helper commit is in base.
export const STRICT_NAVIGATION_VARY =
  'Accept, Sec-Fetch-Mode, Sec-Fetch-Dest, Purpose, Sec-Purpose, Upgrade, X-Requested-With, RSC, Next-Action, Next-Router-Prefetch, Next-Router-State-Tree, x-tsr-serverfn, x-start-server-fn';

export const ALIAS_REDIRECT_VARY = STRICT_NAVIGATION_VARY;

export function isStrictDocumentNavigation(request: Request): boolean {
  if (!isOneOriginDocumentNavigation(request, true)) return false;
  const { headers } = request;
  if (headers.get('x-requested-with')?.trim()) return false;
  for (const name of RSC_OR_SERVERFN_HEADERS) {
    if (headers.has(name)) return false;
  }
  for (const name of ['purpose', 'sec-purpose'] as const) {
    const value = headers.get(name);
    if (value && PREFETCH_TOKEN.test(value)) return false;
  }
  if (/text\/x-component/iu.test(headers.get('accept') ?? '')) return false;
  return true;
}

function canonicalizeMachinePath(pathname: string): string | null {
  if (ENCODED_SEPARATOR_OR_NULL.test(pathname)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (ENCODED_SEPARATOR_OR_NULL.test(decoded)) return null;
  return decoded.replace(/\/{2,}/gu, '/');
}

function matchesMachineTarget(candidate: string, target: string): boolean {
  return candidate === target || candidate.startsWith(`${target}/`);
}

export function classifyMachinePath(
  pathname: string,
  prefixes: readonly string[]
): boolean {
  const canonical = canonicalizeMachinePath(pathname);
  if (canonical === null) return true;
  const unlocalized = canonical.replace(/^\/(?:en|vi)(?=\/|$)/iu, '') || '/';
  const lower = unlocalized.toLowerCase();
  const normalized = lower.replace(/\.+(?=\/|$)/gu, '');
  return prefixes.some((prefix) => {
    const target = prefix.toLowerCase();
    return (
      matchesMachineTarget(lower, target) ||
      matchesMachineTarget(normalized, target)
    );
  });
}

/**
 * Strict document-navigation gate for alias redirects.
 */
export function isAliasDocumentNavigation(request: Request): boolean {
  return isStrictDocumentNavigation(request);
}

export function isAliasMachinePath(
  pathname: string,
  publicAssets?: ReadonlySet<string>
): boolean {
  const prefixes = publicAssets
    ? [...ALIAS_MACHINE_PATH_PREFIXES, ...publicAssets]
    : ALIAS_MACHINE_PATH_PREFIXES;
  return classifyMachinePath(pathname, prefixes);
}

/** Only real GET/HEAD document navigations outside machine paths may redirect. */
export function isAliasRedirectEligible(
  request: Request,
  pathname: string,
  publicAssets?: ReadonlySet<string>
): boolean {
  return (
    isAliasDocumentNavigation(request) &&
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
    isolation: STOREFRONT_MOUNT_ISOLATION,
    unknownHost: 'reject',
  },
  wrapResponse(response, { request, mounts, publicAssets }) {
    const url = new URL(request.url);
    const rawQuery = request.url.split('#', 1)[0]?.match(/\?.*$/u)?.[0] ?? '';
    const destination = `https://store.tuturuuu.com${url.pathname}${rawQuery}`;
    const redirectAlias =
      ALIAS_REDIRECT_HOSTS.has(url.hostname) &&
      isAliasRedirectEligible(request, url.pathname, publicAssets);
    let result = redirectAlias
      ? new Response(null, {
          status: 307,
          headers: {
            Location: destination,
            Vary: ALIAS_REDIRECT_VARY,
          },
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
