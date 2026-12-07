import { normalizeBasePath } from '@tuturuuu/start-bridge/base-path';
import { CSP_REPORT_PATH } from '@tuturuuu/start-bridge/document-security';
import { FIRST_PARTY_SESSION_COOKIE } from '@tuturuuu/start-bridge/mount-isolation';

/** Apex host that mounted stopgaps act on (exact default-port host). */
export const APEX_STOPGAP_HOST = 'tuturuuu.com';

/**
 * Central session cookie patterns (presence only; no auth decision rests on
 * them). Names mirror:
 * - `FIRST_PARTY_SESSION_COOKIE` (`__Host-ttr_session`) in
 *   `packages/start-bridge/src/core/mount-isolation.ts`
 * - `SUPABASE_AUTH_COOKIE` / `SUPABASE_AUTH_COOKIE_PATTERN`
 *   (`sb-<ref>-auth-token`, chunked and `__Secure-`/`__Host-` prefixed) in
 *   `packages/start-bridge/src/core/mount-isolation.ts`,
 *   `packages/auth/src/app-session-core.ts` and
 *   `packages/supabase/src/next/common.ts`
 * - `WEB_APP_SESSION_COOKIE_NAME`, `WEB_APP_SESSION_REFRESH_COOKIE_NAME`,
 *   `APP_SESSION_COOKIE_NAME`, `APP_SESSION_REFRESH_COOKIE_NAME` in
 *   `packages/auth/src/app-session-core.ts` and
 *   `packages/start-bridge/src/start/mounted-session-guard.ts`
 */
const CENTRAL_SESSION_COOKIE_RE =
  /^(?:(?:__(?:Secure|Host)-)?(?:sb-[A-Za-z0-9-]+-auth-token|tuturuuu_web_app_session|tuturuuu_web_app_session_refresh|tuturuuu_app_session|tuturuuu_app_session_refresh)(?:\.\d+)?)$/u;

const EXCLUDED_PREFIXES = [
  '/api',
  '/assets',
  '/_serverFn',
  '/_next',
  '/.well-known',
  '/monitoring',
] as const;

const EXCLUDED_EXACT = new Set([
  CSP_REPORT_PATH,
  '/health',
  '/healthz',
  '/readyz',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/site.webmanifest',
  '/manifest.json',
]);

const STATIC_FILE_EXTENSION_RE =
  /\.(?:js|mjs|cjs|css|map|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|eot|otf|wasm|xml|txt|webmanifest|pdf)$/iu;

const LOCALE_SEGMENT_RE = /^\/(?:en|vi)(?=\/|$)/u;

export interface ApexStopgapConfig {
  /** Mounted base path on `tuturuuu.com`, e.g. `/learn` or `/teach`. */
  basePath: string;
  /** Constant legacy HTTPS origin, e.g. `https://learn.tuturuuu.com`. */
  destinationOrigin: string;
  /**
   * `session-only` keeps public signed-out pages on `tuturuuu.com/<app>` and
   * redirects only requests carrying a central session cookie. `all` redirects
   * every eligible page request.
   */
  mode: 'session-only' | 'all';
  /** App-relative static paths served from ASSETS that must never redirect. */
  publicAssets?: ReadonlySet<string>;
}

function parseFixedHttpsOrigin(origin: string): string {
  const parsed = new URL(origin);
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== origin ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error(`Invalid stopgap destination origin: ${origin}`);
  }
  return parsed.origin;
}

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isVerifyTokenPath(pathname: string): boolean {
  const unlocalized = pathname.replace(LOCALE_SEGMENT_RE, '') || '/';
  return hasPrefix(unlocalized, '/verify-token');
}

function isExcludedPath(
  pathname: string,
  publicAssets?: ReadonlySet<string>
): boolean {
  if (EXCLUDED_EXACT.has(pathname)) return true;
  if (publicAssets?.has(pathname)) return true;
  if (EXCLUDED_PREFIXES.some((prefix) => hasPrefix(pathname, prefix)))
    return true;
  if (isVerifyTokenPath(pathname)) return true;
  if (STATIC_FILE_EXTENSION_RE.test(pathname)) return true;
  return false;
}

function tryDecodePathname(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/**
 * Presence-only check for a central session cookie on `tuturuuu.com`.
 * No authentication or authorization decision rests on this helper.
 */
export function hasCentralSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(';')) {
    const equals = part.indexOf('=');
    if (equals < 0) continue;
    const name = part.slice(0, equals).trim();
    const value = part.slice(equals + 1).trim();
    if (!name || !value) continue;
    if (
      name === FIRST_PARTY_SESSION_COOKIE ||
      CENTRAL_SESSION_COOKIE_RE.test(name)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Temporary stopgap redirect for a broken `tuturuuu.com/<app>` mount whose
 * legacy `<app>.tuturuuu.com` host still serves browser navigations directly
 * (no 301 back to `tuturuuu.com`). Remove this stopgap before attaching the
 * legacy host to `tuturuuu-apex-redirect`, or browsers carrying a session
 * cookie will loop.
 */
export function apexStopgapRedirect(
  request: Request,
  config: ApexStopgapConfig
): Response | null {
  const fixedOrigin = parseFixedHttpsOrigin(config.destinationOrigin);
  const basePath = normalizeBasePath(config.basePath);
  if (!basePath) {
    throw new Error(`Invalid stopgap basePath: ${config.basePath}`);
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (request.headers.get('upgrade')) return null;

  const url = new URL(request.url);
  if (url.host.toLowerCase() !== APEX_STOPGAP_HOST) return null;
  if (!hasPrefix(url.pathname, basePath)) return null;
  if (url.searchParams.has('ttr-health')) return null;

  const stripped = url.pathname.slice(basePath.length);
  const safePath = `/${stripped.replace(/\\/gu, '/').replace(/^\/+/u, '')}`;

  if (isExcludedPath(safePath, config.publicAssets)) return null;
  const decoded = tryDecodePathname(safePath);
  if (decoded !== null) {
    const normalizedDecoded = `/${decoded.replace(/\\/gu, '/').replace(/^\/+/u, '')}`;
    if (isExcludedPath(normalizedDecoded, config.publicAssets)) return null;
  }

  if (
    config.mode === 'session-only' &&
    !hasCentralSessionCookie(request.headers.get('cookie'))
  ) {
    return null;
  }

  const destination = new URL(fixedOrigin);
  destination.pathname = safePath;
  destination.search = url.search;
  if (destination.origin !== fixedOrigin) {
    throw new Error('Stopgap redirect escaped fixed destination origin');
  }

  const headers = new Headers({
    Location: destination.href,
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (config.mode === 'session-only') headers.set('Vary', 'Cookie');

  return new Response(null, { status: 302, headers });
}
