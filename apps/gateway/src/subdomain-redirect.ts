import { getAppBasePath } from '../../../packages/utils/src/app-mounts';
import {
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
  decideOneOriginRequest,
  isStrictDocumentNavigation,
  mergeStrictNavigationVary,
  parseOneOriginRedirectStatus,
  STRICT_NAVIGATION_VARY_HEADER,
} from '../../../packages/utils/src/one-origin-routing';
import { publicAssets as LEARN_PUBLIC_ASSETS } from '../../learn/src/start-bridge/public-assets.bridge.gen';
import { publicAssets as PAY_PUBLIC_ASSETS } from '../../pay/src/start-bridge/public-assets.bridge.gen';
import { publicAssets as STOREFRONT_PUBLIC_ASSETS } from '../../storefront/src/start-bridge/public-assets.bridge.gen';
import { publicAssets as NOVA_PUBLIC_ASSETS } from '../../nova/src/start-bridge/public-assets.bridge.gen';
import { PUBLIC_ASSETS as TASKS_PUBLIC_ASSETS } from '../../tasks/src/runtime/public-assets';
import { publicAssets as TEACH_PUBLIC_ASSETS } from '../../teach/src/start-bridge/public-assets.bridge.gen';
import {
  handleRenamedAppRequest,
  LEGACY_HOST_HSTS,
  RENAMED_APP_DESTINATIONS,
} from './renamed-app-redirect';

/** A Worker service binding. */
interface ServiceBinding {
  fetch(request: Request): Promise<Response>;
}

/**
 * Environment of the `tuturuuu-apex-redirect` Worker, which takes over an
 * app's legacy subdomain (`tasks.tuturuuu.com`) once the app is served at
 * `tuturuuu.com/<app>`.
 */
export interface SubdomainRedirectEnv {
  /** The shared origin's host. Default `tuturuuu.com`. */
  SHARED_HOST?: string;
  /**
   * Comma-separated apps whose subdomain navigations redirect to
   * `https://<SHARED_HOST>/<app><path><query>`. A listed app needs its
   * `APP_<APP>` binding. Removing an app keeps its subdomain served by its
   * own Worker through the binding.
   */
  SUBDOMAIN_REDIRECT_APPS?: string;
  /**
   * `<APP>_LEGACY_REDIRECT_STATUS` (`TASKS_LEGACY_REDIRECT_STATUS`) selects
   * `307` for an app's canary or `301` once its signed-in QA passes. Tasks
   * defaults to `307`; an app without the variable answers `301`.
   */
  TASKS_LEGACY_REDIRECT_STATUS?: string;
  [name: string]: string | ServiceBinding | undefined;
}

const LEGACY_MOUNT_APPS = new Map([
  ['admin', 'infra'],
  ['infrastructure', 'infra'],
  ['store', 'storefront'],
  ['stores', 'storefront'],
  ['storefronts', 'storefront'],
]);

const CONSOLIDATED_WORLDS_BASE_PATHS = new Map([
  ['mind', '/worlds/mind'],
  ['hive', '/worlds/labs'],
]);

const APP_OWNED_SEO_CUTOVERS = new Set(['forms', 'git']);

const APP_LABEL = /^[a-z][a-z0-9-]*$/u;
const HOST_HEADER = /^[a-z0-9.-]+(?::\d+)?$/iu;
const STRICT_REDIRECT_APPS = new Set(['learn', 'teach', 'nova', 'admin']);
/**
 * Apps under the strict canonical apex-cutover contract: strict document navigation
 * only, leading /en preserved, trailing slashes collapsed in the same single
 * hop, and raw query preserved byte-for-byte. Isolated from earlier hosts.
 */
const STRICT_CANONICAL_REDIRECT_APPS = new Set([
  'chat',
  'cms',
  'external',
  'inventory',
  'pay',
  'playground',
  'research',
  'store',
  'storefront',
  'storefronts',
  'stores',
  'track',
  'workspace',
]);

export const MACHINE_PATH_PREFIXES = CANONICAL_MACHINE_PATH_PREFIXES;

function localizedPrefixes(prefixes: readonly string[]) {
  return prefixes.flatMap((prefix) => [prefix, `/en${prefix}`, `/vi${prefix}`]);
}

const MACHINE_PATHS = localizedPrefixes(MACHINE_PATH_PREFIXES);
const APP_MACHINE_PATHS = new Map([
  // AI Studio's key-authenticated public API.
  ['ai', localizedPrefixes(['/v1'])],
  ['calendar', localizedPrefixes(['/_calendar/functions'])],
  ['mail', localizedPrefixes(['/_mail'])],
  ['nova', localizedPrefixes(['/monitoring'])],
  [
    'pay',
    localizedPrefixes([
      '/checkout',
      '/checkouts',
      '/invoice',
      '/invoices',
      '/payment',
      '/payments',
      '/callback',
      '/callbacks',
      '/webhook',
      '/webhooks',
    ]),
  ],
  ['research', localizedPrefixes(['/login'])],
  ['tasks', localizedPrefixes(['/webhooks'])],
  [
    'meet',
    localizedPrefixes([
      '/live-connect',
      '/realtime',
      '/_meet',
      '/native-collaboration',
    ]),
  ],
]);
const APP_MACHINE_PATH_PATTERNS = new Map<string, readonly RegExp[]>([
  // Polar checkout success return URL (`/<wsId>/billing/success?checkoutId=...`).
  ['pay', [/^\/(?:(?:en|vi)\/)?[^/]+\/billing\/success(?:\/|\.|$)/u]],
]);
export const APP_PUBLIC_ASSETS = new Map<string, ReadonlySet<string>>([
  ['learn', LEARN_PUBLIC_ASSETS],
  ['nova', NOVA_PUBLIC_ASSETS],
  ['pay', PAY_PUBLIC_ASSETS],
  ['storefront', STOREFRONT_PUBLIC_ASSETS],
  ['tasks', TASKS_PUBLIC_ASSETS],
  ['teach', TEACH_PUBLIC_ASSETS],
]);

function appMachinePaths(app: string, registryApp: string) {
  const own = APP_MACHINE_PATHS.get(app) ?? [];
  if (registryApp === app) return own;
  return [...own, ...(APP_MACHINE_PATHS.get(registryApp) ?? [])];
}

function appMachinePathPatterns(app: string, registryApp: string) {
  const own = APP_MACHINE_PATH_PATTERNS.get(app) ?? [];
  if (registryApp === app) return own;
  return [...own, ...(APP_MACHINE_PATH_PATTERNS.get(registryApp) ?? [])];
}

function appPublicAssets(app: string, registryApp: string) {
  const own = APP_PUBLIC_ASSETS.get(app);
  const canonical =
    registryApp === app ? undefined : APP_PUBLIC_ASSETS.get(registryApp);
  if (!own) return canonical;
  if (!canonical) return own;
  return new Set([...own, ...canonical]);
}

/**
 * Extracts the raw request pathname directly from `request.url` before WHATWG
 * URL normalization collapses dot-segments (`/a/%2e%2e/dashboard` -> `/dashboard`)
 * or rewrites raw backslashes (`\` -> `/`). Returns `null` (fail closed) on
 * malformed URLs or any raw backslash in the authority or path.
 */
function extractRawPathname(rawUrl: string): string | null {
  const withoutFragment = rawUrl.split('#', 1)[0] ?? '';
  const withoutQuery = withoutFragment.split('?', 1)[0] ?? '';
  const schemeEnd = withoutQuery.indexOf('://');
  if (schemeEnd === -1) return null;
  const afterScheme = withoutQuery.slice(schemeEnd + 3);
  if (afterScheme.includes('\\')) return null;
  const slashIndex = afterScheme.indexOf('/');
  return slashIndex === -1 ? '/' : afterScheme.slice(slashIndex);
}

function hasHostileHostHeader(request: Request, url: URL) {
  const rawHost = request.headers.get('host');
  if (rawHost === null) return false;
  const trimmed = rawHost.trim().toLowerCase();
  if (!HOST_HEADER.test(trimmed)) return true;
  const normalized =
    url.protocol === 'https:' && trimmed.endsWith(':443')
      ? trimmed.slice(0, -4)
      : url.protocol === 'http:' && trimmed.endsWith(':80')
        ? trimmed.slice(0, -3)
        : trimmed;
  return normalized !== url.host.toLowerCase();
}

function withStrictNavigationVary(response: Response): Response {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  headers.set('Vary', mergeStrictNavigationVary(headers.get('vary')));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function plain(status: number, body: string) {
  return new Response(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' },
  });
}

/** An app's legacy navigation status: its configured canary `307` or `301`. */
function legacyRedirectStatus(app: string, env: SubdomainRedirectEnv) {
  const configured =
    env[`${app.replace(/-/gu, '_').toUpperCase()}_LEGACY_REDIRECT_STATUS`];
  if (
    typeof configured === 'string' ||
    app === 'tasks' ||
    STRICT_CANONICAL_REDIRECT_APPS.has(app)
  )
    return parseOneOriginRedirectStatus(
      typeof configured === 'string' ? configured : undefined
    );
  return 301;
}

/**
 * Navigation status for a listed host without its `APP_<APP>` binding. A
 * Worlds-consolidated host (Mind, Hive) has no Worker to fall back to, so its
 * configured `307` canary or `301` applies, and an unset or blank status
 * answers `302`, so `301` is always an explicit choice. Every other unbound
 * host answers `302` until its binding is restored.
 */
function unboundRedirectStatus(app: string, env: SubdomainRedirectEnv) {
  const configured =
    env[`${app.replace(/-/gu, '_').toUpperCase()}_LEGACY_REDIRECT_STATUS`];
  return CONSOLIDATED_WORLDS_BASE_PATHS.has(app) &&
    typeof configured === 'string' &&
    configured.trim()
    ? parseOneOriginRedirectStatus(configured)
    : 302;
}

/** The app binding for a `<app>.<SHARED_HOST>` request, by host label. */
export function subdomainApp(url: URL, env: SubdomainRedirectEnv) {
  if (url.username || url.password || url.port) return null;
  const shared = (env.SHARED_HOST ?? 'tuturuuu.com').toLowerCase();
  const host = url.hostname.toLowerCase();
  if (!host.endsWith(`.${shared}`)) return null;
  const app = host.slice(0, -(shared.length + 1));
  if (!APP_LABEL.test(app)) return null;
  const listed = (env.SUBDOMAIN_REDIRECT_APPS ?? '')
    .split(',')
    .some((entry) => entry.trim().toLowerCase() === app);
  const candidate = env[`APP_${app.replace(/-/gu, '_').toUpperCase()}`];
  const binding =
    candidate &&
    typeof candidate === 'object' &&
    typeof candidate.fetch === 'function'
      ? candidate
      : null;
  // A renamed app's host stays served after its Worker is retired.
  if (!binding && !listed && !RENAMED_APP_DESTINATIONS.has(app)) return null;
  return { app, shared, binding, listed };
}

/**
 * Redirects a listed app's subdomain navigations to its shared-origin mount
 * and hands every other request (machine paths, fetches, unlisted apps) to the
 * app Worker unchanged, so in-flight API calls, uploads and auth callbacks on
 * the subdomain keep working.
 */
export async function handleSubdomainRedirect(
  request: Request,
  env: SubdomainRedirectEnv
): Promise<Response> {
  const url = new URL(request.url);
  if (hasHostileHostHeader(request, url)) return plain(400, 'Bad Request');
  const target = subdomainApp(url, env);
  if (!target) return plain(404, 'Not Found');
  const { listed } = target;
  const renamedDestination = RENAMED_APP_DESTINATIONS.get(target.app);
  if (listed && renamedDestination) {
    return handleRenamedAppRequest(request, {
      destination: renamedDestination,
      shared: target.shared,
      binding: target.binding,
      machinePaths: [
        ...MACHINE_PATHS,
        ...(APP_MACHINE_PATHS.get(target.app) ?? []),
      ],
    });
  }
  if (
    listed &&
    target.app !== 'mastermind' &&
    !APP_OWNED_SEO_CUTOVERS.has(target.app)
  ) {
    const isTasks = target.app === 'tasks';
    // Mind and Hive keep no Worker after the Worlds consolidation, so their
    // hosts run unbound on purpose: they keep the ordinary navigation rules
    // instead of the strict missing-binding fallback, and every repeated
    // slash collapses before the machine-path check.
    const consolidated = CONSOLIDATED_WORLDS_BASE_PATHS.has(target.app);
    const canonicalStrict = STRICT_CANONICAL_REDIRECT_APPS.has(target.app);
    const registryApp = LEGACY_MOUNT_APPS.get(target.app) ?? target.app;
    const basePath =
      CONSOLIDATED_WORLDS_BASE_PATHS.get(target.app) ??
      getAppBasePath(registryApp) ??
      `/${target.app}`;
    const sharedOrigin = `https://${target.shared}`;
    const rawQuery = url.href.split('#', 1)[0]?.match(/\?.*$/u)?.[0] ?? '';

    if (canonicalStrict) {
      // Strict canonical hosts never emit a 302 fallback when their service
      // binding is absent; fall through to 503 with no Location.
      if (target.binding) {
        const rawPathname = extractRawPathname(request.url);
        const rawStrictQuery =
          request.url.split('#', 1)[0]?.match(/\?.*$/u)?.[0] ?? '';
        const classification =
          rawPathname === null
            ? { machine: true as const }
            : classifyMachinePath(
                rawPathname,
                [
                  ...MACHINE_PATH_PREFIXES,
                  ...appMachinePaths(target.app, registryApp),
                ],
                {
                  publicAssets: appPublicAssets(target.app, registryApp),
                  patterns: appMachinePathPatterns(target.app, registryApp),
                }
              );
        if (
          rawPathname !== null &&
          !classification.machine &&
          isStrictDocumentNavigation(request)
        ) {
          // Build the destination from the original pathname, collapsing only
          // trailing slashes so distinct paths like //a and /a never merge.
          const suffix =
            rawPathname === '/' ? '' : rawPathname.replace(/\/+$/u, '');
          const status = legacyRedirectStatus(target.app, env);
          return new Response(null, {
            status,
            headers: {
              Location: `${new URL(sharedOrigin).origin}${basePath}${suffix}${rawStrictQuery}`,
              'Cache-Control': 'no-store',
              'Strict-Transport-Security': LEGACY_HOST_HSTS,
              Vary: STRICT_NAVIGATION_VARY_HEADER,
            },
          });
        }
      }
    } else {
      const legacyStrict =
        STRICT_REDIRECT_APPS.has(target.app) ||
        (!target.binding && !consolidated);
      const path = consolidated
        ? url.pathname.replace(/\/{2,}/gu, '/')
        : isTasks
          ? url.pathname.replace(/^\/{2,}/u, '/')
          : url.pathname;
      const decisionRequest =
        path === url.pathname
          ? request
          : new Request(`${url.origin}${path}${rawQuery}`, {
              method: request.method,
              headers: request.headers,
            });
      const decision = decideOneOriginRequest(decisionRequest, {
        basePath,
        sharedOrigin,
        subdomainOrigin: `https://${url.host.toLowerCase()}`,
        mode: 'on',
        redirectStatus: target.binding
          ? legacyRedirectStatus(target.app, env)
          : unboundRedirectStatus(target.app, env),
        basePathReady: true,
        requireDocumentNavigation: legacyStrict
          ? 'strict'
          : isTasks || consolidated,
        preserveTrailingSlash: isTasks || legacyStrict,
        preserveRequestPath: legacyStrict,
        machinePaths: appPublicAssets(target.app, registryApp),
        normalizeMachinePath: isTasks
          ? (pathname) => pathname.replace(/\/{2,}/gu, '/')
          : undefined,
        machinePathPrefixes: [
          ...MACHINE_PATHS,
          ...appMachinePaths(target.app, registryApp),
        ],
        machinePathPatterns: appMachinePathPatterns(target.app, registryApp),
      });
      if (decision.action === 'redirect') {
        const { response } = decision;
        if (!legacyStrict && !isTasks && /^\/en(?:\/|$)/u.test(path)) {
          const mount = `${new URL(sharedOrigin).origin}${basePath}`;
          const appPath = path.slice('/en'.length).replace(/\/+$/u, '');
          response.headers.set('Location', `${mount}${appPath}${rawQuery}`);
        }
        response.headers.set('Strict-Transport-Security', LEGACY_HOST_HSTS);
        return response;
      }
    }
  }
  if (target.binding) {
    const upstream = await target.binding.fetch(request);
    return listed && STRICT_CANONICAL_REDIRECT_APPS.has(target.app)
      ? withStrictNavigationVary(upstream)
      : upstream;
  }
  if (!listed) return plain(404, 'Not Found');
  const unavailable = plain(503, 'Legacy service unavailable');
  unavailable.headers.set('Strict-Transport-Security', LEGACY_HOST_HSTS);
  return unavailable;
}
