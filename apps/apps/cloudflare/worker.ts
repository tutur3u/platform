import { refuseMachineRedirect } from '@tuturuuu/start-bridge/app-redirect';
import {
  createNonce,
  defaultContentSecurityPolicy,
} from '@tuturuuu/start-bridge/csp';
import {
  secureBridgeDocument,
  collectDocumentSecurityReport,
  CSP_REPORT_PATH,
} from '@tuturuuu/start-bridge/start/app-config';
import { createBasePath } from '@tuturuuu/start-bridge/base-path';
import {
  hasAmbiguousSupabaseSession,
  isolateMountedRequest,
  type MountIsolationConfig,
  scopeMountedResponseCookies,
  stripMountedSupabaseWrites,
} from '@tuturuuu/start-bridge/mount-isolation';
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { withHstsResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { admitMountedMutation } from '@tuturuuu/start-bridge/start/csrf-admission';
import { stripMountedSessionWrites } from '@tuturuuu/start-bridge/start/mounted-session-guard';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import { enforceStagingCookiePolicy } from '@tuturuuu/utils/staging-cookie-policy';
import { workerBuildInfo } from '@tuturuuu/utils/worker-build-info';
import { apiRequest } from '../src/native/api.server';
import {
  canonicalLocaleRedirect,
  localeCookie,
  requestLocale,
} from '../src/native/locale';
import { gatewayDestination } from '../src/native/redirect';
import {
  appendContextCookies,
  withRequestContext,
} from '../src/native/request-context';

export interface AppsEnvironment {
  ASSETS: { fetch(request: Request): Promise<Response> };
  INTERNAL_WEB_API_ORIGIN?: string;
  TUTURUUU_NOINDEX?: string;
  TTR_TRUSTED_TYPES_APPS?: string;
  APPS_CANONICAL_HOST_ENABLED?: string;
}
const publicPaths = new Set([
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/site.webmanifest',
]);
const handler = createBridgeStartHandler();
const appMounts = {
  app: 'apps',
  rootHosts: ['apps.tuturuuu.com'],
  mountHosts: ['tuturuuu.com'],
  basePath: '/apps',
};

/**
 * Same-origin isolation on tuturuuu.com/apps: Apps code sees only its locale
 * cookie, the logout fence and an access-token-only Supabase session, and
 * writes only NEXT_LOCALE, host-only at Path=/apps.
 */
const APPS_ISOLATION: MountIsolationConfig = { ownedCookies: ['NEXT_LOCALE'] };
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Serves the subdomain root as is. A mounted request is admitted like any
 * bridge mount (same-origin mutations only, no ambiguous session cookies),
 * isolated on the way in, and its Set-Cookie headers are confined to the
 * mount on the way out.
 */
export async function appsRequest(request: Request, env: AppsEnvironment) {
  const url = new URL(request.url);
  const mount = resolveAppBase(url, appMounts);
  if (!mount || mount.mode === 'root') return serveApps(request, env);
  const appPath = url.pathname.slice(mount.basePath.length) || '/';
  if (
    !SAFE_METHODS.has(request.method) &&
    hasAmbiguousSupabaseSession(request.headers.get('cookie'))
  )
    return new Response('Ambiguous session', {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  const refused = admitMountedMutation({ appPath, mode: 'enforce', request });
  if (refused) return refused;
  const response = await serveApps(
    isolateMountedRequest(request, APPS_ISOLATION),
    env
  );
  return scopeMountedResponseCookies(
    stripMountedSupabaseWrites(stripMountedSessionWrites(response)),
    mount.basePath,
    APPS_ISOLATION
  );
}

async function serveApps(request: Request, env: AppsEnvironment) {
  const requestUrl = new URL(request.url);
  const mount = resolveAppBase(requestUrl, appMounts);
  if (!mount) return new Response('Not Found', { status: 404 });
  const base = createBasePath({ app: appMounts.app, basePath: mount.basePath });
  const routed = base.stripRequest(request);
  if (!routed) return new Response('Not Found', { status: 404 });
  const url = new URL(routed.url);
  if (url.pathname === CSP_REPORT_PATH)
    return collectDocumentSecurityReport(request);
  const nonce = createNonce();
  const result = await withRequestContext(
    request,
    async () => {
      if (
        (!base.isRoot || url.hostname === 'apps.tuturuuu.com') &&
        env.APPS_CANONICAL_HOST_ENABLED !== '1'
      )
        return new Response('Staging gateway only', {
          status: 503,
          headers: {
            'Cache-Control': 'private, no-store',
            'X-Robots-Tag': 'noindex, nofollow, nosnippet',
          },
        });
      const identity = workerBuildInfo(routed, 'apps');
      if (identity) return identity;
      let response: Response;
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        if (!base.isRoot) return new Response('Not Found', { status: 404 });
        response = await apiRequest(
          routed,
          env.INTERNAL_WEB_API_ORIGIN ?? 'https://tuturuuu.com'
        );
      } else if (
        url.pathname.startsWith('/assets/') ||
        publicPaths.has(url.pathname)
      ) {
        response = await env.ASSETS.fetch(routed);
      } else {
        try {
          decodeURIComponent(url.pathname);
        } catch {
          return new Response('Invalid path', { status: 400 });
        }
        if (
          !['GET', 'HEAD'].includes(request.method) &&
          !url.pathname.startsWith('/_serverFn/')
        ) {
          return new Response(null, {
            status: 405,
            headers: { Allow: 'GET, HEAD' },
          });
        }
        const canonical = canonicalLocaleRedirect(routed, base.basePath);
        if (canonical)
          response = refuseMachineRedirect(routed, url.pathname, canonical);
        else {
          const destination = gatewayDestination(url);
          response =
            destination.kind === 'redirect'
              ? new Response(null, {
                  status: 307,
                  headers: { Location: destination.href },
                })
              : await handler.fetch(routed);
        }
        response = new Response(response.body, response);
        response.headers.set('Cache-Control', 'private, no-store');
        response.headers.append(
          'Vary',
          'Cookie, Authorization, Accept-Language'
        );
        if (!canonical)
          response.headers.append(
            'Set-Cookie',
            localeCookie(request, requestLocale(request))
          );
      }
      response = appendContextCookies(response);
      if (env.TUTURUUU_NOINDEX === '1' || url.pathname !== '/')
        response.headers.set('X-Robots-Tag', 'noindex, nofollow, nosnippet');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      response.headers.set('X-Frame-Options', 'DENY');
      response.headers.set(
        'Referrer-Policy',
        'strict-origin-when-cross-origin'
      );
      return request.method === 'HEAD'
        ? new Response(null, response)
        : response;
    },
    base.basePath,
    nonce
  );
  if (
    result.headers.get('Content-Type')?.includes('text/html') &&
    !url.pathname.startsWith('/api/')
  )
    result.headers.set(
      'Content-Security-Policy',
      defaultContentSecurityPolicy(nonce)
    );
  return secureBridgeDocument(
    enforceStagingCookiePolicy(request, base.finalizeResponse(result)),
    {
      request,
      env,
      app: 'apps',
      basePath: base.basePath,
      policies: ['dompurify'],
    }
  );
}
export default { fetch: withHstsResponsePolicy(appsRequest) };
