import { isOneOriginDocumentNavigation } from '../../../packages/utils/src/one-origin-routing';
import { withWorkerRequestLog } from '../../../packages/utils/src/worker-request-log';
import {
  createApiPathAdmission,
  UNSERVED_API_FAMILIES,
} from './api-path-admission';
import { buildInfoRouteResponse } from './build-info-route';
import { acceptanceRobots, isAcceptanceHost } from './acceptance-host';
import { lmsRedirectDestination } from './lms-redirect';
import { mastermindRedirect } from './mastermind-redirect';
import { matchMountWebPath } from './mount-web-paths';
import { hasAmbiguousOriginPath, originRequest } from './origin-request';
import {
  rewriteLinkHeader,
  rewriteLocation,
  withPublicLink,
} from './origin-response-headers';
import {
  isPublicWikiRead,
  limitPublicWikiRequest,
  type PublicWikiRateLimiter,
} from './public-wiki-limit';
import { serviceWorkerScriptRefusal } from './service-worker-scripts';
import { HOP_HEADER, mountedRequest } from './forwarding-headers';
import { applyMarketingRobots } from './marketing-robots';
import { isScannerProbe, scannerProbeResponse } from './scanner-probe';
import { taskBoardLinkRedirect } from './task-board-link-redirect';
import { dispatchWebFamily, webFamilyTarget } from './web-family';
import { vinextFamilyTarget, webFallbackTarget } from './web-route-table';
import {
  bypassReason,
  hasAuthCookie,
  cacheKey,
  inspectAssetBody,
  FRESH_SECONDS,
  freshness,
  isStorable,
  readStorableBody,
  localeBucket,
  STALE_SECONDS,
  type StoreDecision,
} from './cache-rules';
import {
  type Manifest,
  manifest as defaultManifest,
  matchRoute,
  type RouteMatch,
} from './manifest';

export { rewriteLinkHeader, rewriteLocation } from './origin-response-headers';

export interface Env {
  /** Explicit deployment robots override, including cached Marketing pages. */
  TUTURUUU_NOINDEX?: string;
  /** Hostname clients use; origin redirects to the origin host map to it. */
  PUBLIC_HOST?: string;
  /** Comma-separated page groups served by MARKETING_ORIGIN (empty: none). */
  GATEWAY_MARKETING_GROUPS?: string;
  /** Origin of the apps/marketing Worker, e.g. https://marketing.tuturuuu.com. */
  MARKETING_ORIGIN?: string;
  /** `true` honours origin `no-store`/`private` on cacheable routes. */
  GATEWAY_RESPECT_ORIGIN_CACHE_CONTROL?: string;
  /**
   * Comma-separated mounts of apps served at `tuturuuu.com/<app>`: an exact
   * entry (`/learn`) admits the bare path with any query, and an explicit
   * subtree entry (`/learn/*`) admits its nested paths. Admitted requests on
   * PUBLIC_HOST reach the app Worker through the service binding
   * `MOUNT_<SEGMENT>` (`MOUNT_LEARN`) with prefix and query unchanged. `/api`
   * never mounts. Unlisted or unbound paths go to the web families.
   * Clearing an app's entries is part of that app's one-step rollback.
   */
  GATEWAY_MOUNTED_PATHS?: string;
  /**
   * `true` lets the listed and bound `/research` mount reach the Research
   * Worker. Any other value, or none, keeps every `/research` path on the web
   * families exactly as if the mount were not listed.
   */
  RESEARCH_ROUTING_ENABLED?: string;
  /** Redirect tuturuuu.com/mastermind after its host passes acceptance. */
  GATEWAY_MASTERMIND_REDIRECT?: string;
  /** Activate legacy redirects after the LMS mount passes acceptance. */
  GATEWAY_LMS_REDIRECTS?: string;
  /**
   * `1` releases the exact private robots value on eligible canonical
   * Marketing pages that the Marketing Worker sent without its provenance
   * marker (builds older than the marker). Removing it is the rollback.
   */
  GATEWAY_MARKETING_LEGACY_ROBOTS?: string;
  /**
   * Comma-separated web family ids (`api-identity`). A listed family whose
   * service binding (`WEB_FAMILY_<ID>`) exists serves its manifest paths;
   * every other Web path goes to the bound fallback family (web-rest), and
   * without it the gateway answers 503. Rollback is a previous gateway version.
   */
  GATEWAY_WEB_FAMILIES?: string;
  /**
   * Comma-separated Start phase ids (apps/web/cloudflare/start-phases.json).
   * A route a phase claimed is served by the Start family only while that
   * phase is listed here, `start` is in GATEWAY_WEB_FAMILIES and
   * WEB_FAMILY_START is bound; otherwise its previous family serves it.
   * Removing a phase id is that phase's rollback.
   */
  GATEWAY_WEB_START_PHASES?: string;
  /** Hostname of the staging acceptance gateway, kept out of search engines. */
  GATEWAY_ACCEPTANCE_HOST?: string;
  /**
   * Worker secret (at least 32 characters) shared with Web's
   * `TRUSTED_PROXY=cloudflare-origin`: signs the visitor's `cf-connecting-ip`
   * into `x-tuturuuu-origin-auth` on web family requests.
   */
  TRUSTED_PROXY_ORIGIN_SECRET?: string;
  /** Native per-client limit before a Wiki reader can reach Web storage. */
  PUBLIC_WIKI_RATE_LIMIT?: PublicWikiRateLimiter;
  [name: string]: string | ServiceBinding | PublicWikiRateLimiter | undefined;
}

/** A Worker service binding. */
export interface ServiceBinding {
  fetch(request: Request): Promise<Response>;
}

const MOUNT_PATH_PATTERN = /^\/[a-z][a-z0-9-]*$/u;

/**
 * Mounts held behind their own routing switch. Until the switch reads exactly
 * `true`, a listed and bound mount still resolves to the web families, before
 * any service binding is touched.
 */
const MOUNT_ROUTING_SWITCHES: Readonly<Record<string, string>> = Object.freeze({
  '/research': 'RESEARCH_ROUTING_ENABLED',
});

function mountRoutingEnabled(mount: string, env: Env): boolean {
  const name = MOUNT_ROUTING_SWITCHES[mount];
  return name === undefined || env[name] === 'true';
}

/** Resolve the raw mount before validating paths shared with Web. */
function mountedAppTarget(
  request: Request,
  env: Env,
  url = new URL(request.url)
): { binding: ServiceBinding; pathname: string } | 'invalid' | null {
  // Fail closed: without a configured public host nothing mounts.
  if (!env.PUBLIC_HOST || url.host !== env.PUBLIC_HOST) return null;
  const { pathname } = url;
  const mount = `/${pathname.split('/')[1] ?? ''}`;
  if (!MOUNT_PATH_PATTERN.test(mount) || mount === '/api') return null;
  const listed = (env.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim());
  const admitted =
    pathname === mount ? listed.includes(mount) : listed.includes(`${mount}/*`);
  if (!admitted || !mountRoutingEnabled(mount, env)) return null;
  const name = `MOUNT_${mount.slice(1).replace(/-/gu, '_').toUpperCase()}`;
  const binding = env[name];
  if (
    !binding ||
    typeof binding !== 'object' ||
    !('fetch' in binding) ||
    typeof binding.fetch !== 'function'
  )
    return null;
  const owner = matchMountWebPath(request.url, pathname, mount);
  if (owner === 'invalid') return 'invalid';
  return owner === 'mount' ? { binding, pathname } : null;
}

/** The service binding admitted for this public-host path, if any. */
export function mountedAppBinding(
  request: Request,
  env: Env
): ServiceBinding | null {
  const target = mountedAppTarget(request, env);
  return target === 'invalid' ? null : (target?.binding ?? null);
}

export interface CacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

export interface HandlerDeps {
  cache: () => CacheLike | Promise<CacheLike>;
  now: () => number;
  manifest: Manifest;
}

const STORED_AT = 'x-gateway-stored-at';
const STORED_IMMUTABLE = 'x-gateway-stored-immutable';
const IMMUTABLE_CLIENT_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const PAGE_CLIENT_CACHE_CONTROL = 'public, max-age=0, must-revalidate';

function plain(status: number, body: string) {
  return new Response(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' },
  });
}

/**
 * The configured HTTP origin for `originName`. Web (the manifest default) has
 * none: its families serve it over service bindings, and the deprecated
 * WEB_ORIGIN variable is never read.
 */
function resolveOrigin(env: Env, manifest: Manifest, originName: string) {
  if (originName === manifest.default.origin) return null;
  const envName = manifest.origins[originName]?.env;
  const raw = envName ? env[envName] : undefined;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Requests that depend on a signed-in session or on the Next app (RSC and
 * server actions) always go to the web families, even for a flagged group, so a
 * signed-in visitor keeps today's behavior (for example `/` redirects them to
 * their workspace).
 */
function needsWebOrigin(request: Request) {
  const headers = request.headers;
  return (
    headers.has('authorization') ||
    headers.has('rsc') ||
    headers.has('next-router-prefetch') ||
    headers.has('next-router-state-tree') ||
    headers.has('next-action') ||
    new URL(request.url).searchParams.has('_rsc') ||
    hasAuthCookie(headers.get('cookie'))
  );
}

function flaggedGroups(env: Env) {
  return new Set(
    (env.GATEWAY_MARKETING_GROUPS ?? '')
      .split(',')
      .map((group) => group.trim())
      .filter(Boolean)
  );
}

/**
 * The HTTP origin a matched route uses: its flagged origin when the group flag
 * is on and that origin is configured, otherwise its own configured non-Web
 * origin. A null url means the web families serve the request.
 */
function chooseOrigin(
  env: Env,
  manifest: Manifest,
  match: RouteMatch,
  request: Request
) {
  if (
    match.group &&
    !needsWebOrigin(request) &&
    match.flagOrigin &&
    flaggedGroups(env).has(match.group)
  ) {
    const flagged = resolveOrigin(env, manifest, match.flagOrigin);
    if (flagged) return { url: flagged, flagged: true };
  }
  // A route that names an optional origin (for example the marketing assets)
  // falls back to the web families while that origin is not configured.
  return { url: resolveOrigin(env, manifest, match.origin), flagged: false };
}

const NO_FOLLOW = { redirect: 'manual' } as const;

function withGatewayHeader(
  response: Response,
  state: string,
  extra: Record<string, string> = {}
) {
  const next = new Response(response.body, response);
  next.headers.set('x-gateway-cache', state);
  for (const [name, value] of Object.entries(extra)) {
    next.headers.set(name, value);
  }
  return next;
}

async function proxy(
  prepareOrigin: () => Request,
  origin: URL,
  env: Env,
  state: string,
  extra: Record<string, string> = {}
) {
  let response: Response;
  try {
    response = await fetch(prepareOrigin(), NO_FOLLOW);
  } catch {
    return plain(502, 'gateway origin unreachable');
  }
  const next = withGatewayHeader(response, state, extra);
  rewriteLocation(next, origin, env.PUBLIC_HOST);
  rewriteLinkHeader(next, origin, env.PUBLIC_HOST);
  return next;
}

function servedFromCache(
  cached: Response,
  state: 'HIT' | 'STALE',
  storedAt: number,
  nowMs: number,
  head: boolean,
  isPage: boolean
) {
  const response = new Response(head ? null : cached.body, cached);
  response.headers.delete(STORED_AT);
  response.headers.set('x-gateway-cache', state);
  response.headers.set('age', String(Math.floor((nowMs - storedAt) / 1000)));
  if (cached.headers.get(STORED_IMMUTABLE) === '1') {
    response.headers.set('cache-control', IMMUTABLE_CLIENT_CACHE_CONTROL);
  }
  response.headers.delete(STORED_IMMUTABLE);
  if (isPage) response.headers.set('cache-control', PAGE_CLIENT_CACHE_CONTROL);
  return response;
}

function storedCopy(
  response: Response,
  body: ArrayBuffer,
  nowMs: number,
  preserveImmutable: boolean
) {
  const copy = new Response(body, response);
  // The body was read in JS, so it is decoded; the edge encodes it again.
  copy.headers.delete('content-encoding');
  copy.headers.delete('transfer-encoding');
  copy.headers.set('content-length', String(body.byteLength));
  copy.headers.set(
    'cache-control',
    `public, max-age=${FRESH_SECONDS + STALE_SECONDS}`
  );
  copy.headers.delete('set-cookie');
  copy.headers.delete(STORED_IMMUTABLE);
  if (
    preserveImmutable &&
    response.headers.get('cache-control') === IMMUTABLE_CLIENT_CACHE_CONTROL
  ) {
    copy.headers.set(STORED_IMMUTABLE, '1');
  }
  copy.headers.set(STORED_AT, String(nowMs));
  return copy;
}

export function createHandler(deps: HandlerDeps) {
  async function refresh(
    prepareOrigin: () => Request,
    origin: URL,
    key: string,
    options: {
      respectOriginCacheControl: boolean;
      preserveImmutable: boolean;
    },
    publicHost: string | undefined
  ) {
    try {
      const response = withPublicLink(
        await fetch(prepareOrigin(), NO_FOLLOW),
        origin,
        publicHost
      );
      if (!isStorable(response, options).store) {
        await response.body?.cancel();
        return;
      }
      // Pages and assets alike: only a complete, non-empty body replaces
      // the stale entry.
      const body = await readStorableBody(response);
      if (!body) return;
      await (
        await deps.cache()
      ).put(
        new Request(key),
        storedCopy(response, body, deps.now(), options.preserveImmutable)
      );
    } catch {
      // A failed refresh leaves the stale entry for the next attempt.
    }
  }

  const admitApiPath = createApiPathAdmission(deps.now, UNSERVED_API_FAMILIES);

  async function handle(request: Request, env: Env, ctx?: WaitUntil) {
    if (request.headers.has(HOP_HEADER)) {
      return plain(508, 'gateway loop detected');
    }
    const robots = acceptanceRobots(request, env);
    if (robots) return robots;
    // Exact build-info routes precede every redirect and Web family; an active
    // app mount serves its own build-info instead.
    const buildInfo = await buildInfoRouteResponse(
      request,
      env,
      (target) => mountedAppTarget(target, env) !== null
    );
    if (buildInfo) return buildInfo;
    const mastermind = mastermindRedirect(request, env);
    if (mastermind) return mastermind;
    if (env.GATEWAY_LMS_REDIRECTS === '1') {
      const target = lmsRedirectDestination(request);
      if (
        target &&
        mountedAppBinding(new Request('https://tuturuuu.com/lms'), env) &&
        mountedAppBinding(new Request(target), env)
      ) {
        return new Response(null, {
          status: 301,
          headers: {
            Location: target.href,
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
    }
    const boardLink = taskBoardLinkRedirect(request, (target) =>
      Boolean(mountedAppBinding(target, env))
    );
    if (boardLink) return boardLink;
    const requestUrl = new URL(request.url);
    // Keep the same apex origin and use the ordinary Admin mount, including
    // its shared-session, forwarding-header and CSRF checks.
    if (
      requestUrl.host === env.PUBLIC_HOST &&
      /^\/api\/v1\/infrastructure\/canary-access(?:\/(?:record|installs))?$/.test(
        requestUrl.pathname
      )
    ) {
      requestUrl.pathname = '/admin' + requestUrl.pathname;
      request = new Request(requestUrl, request);
      if (!mountedAppBinding(request, env)) return plain(404, 'off');
    }
    const { pathname } = requestUrl;
    // Web keeps an entry page at the bare path of some mounted apps and sends
    // it to its own `/<workspace>/<app>`, so those locale aliases must move to
    // the mount here. localized-mount-aliases.test.ts checks every such app.
    const localizedMount =
      /^\/(en|vi)\/(docs|finance|tasks|wiki|slides|sheets|whiteboards)\/?$/u.exec(
        pathname
      );
    if (
      localizedMount &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      const [, locale, app] = localizedMount;
      const url = new URL(requestUrl);
      url.pathname = `/${app}/${locale}`;
      if (
        (app !== 'tasks' || isOneOriginDocumentNavigation(request)) &&
        mountedAppBinding(new Request(url), env)
      ) {
        return new Response(null, {
          status: app === 'finance' || app === 'tasks' ? 307 : 308,
          headers: { Location: url.href, 'Cache-Control': 'no-store' },
        });
      }
    }
    // Admitted mounts precede the Web manifest and cache.
    const mounted = mountedAppTarget(request, env, requestUrl);
    if (isPublicWikiRead(pathname, Boolean(mounted && mounted !== 'invalid'))) {
      const blocked = await limitPublicWikiRequest(
        request,
        env.PUBLIC_WIKI_RATE_LIMIT
      );
      if (blocked) return blocked;
    }
    if (mounted === 'invalid') return plain(400, 'invalid gateway mount path');
    if (mounted) {
      try {
        const response = await mounted.binding.fetch(
          mountedRequest(request, mounted.pathname)
        );
        // Keep the upstream WebSocket attached to its upgrade response.
        return response.status === 101
          ? response
          : withGatewayHeader(response, 'MOUNT');
      } catch {
        return plain(502, 'gateway mounted app unreachable');
      }
    }
    // Mounted apps own their paths (repository files in a code viewer can
    // end in `.sql` or `.env`); only Web and Marketing paths are filtered.
    if (isScannerProbe(pathname)) return scannerProbeResponse();
    const rejected = admitApiPath(request, pathname);
    if (rejected) return rejected;
    const match = matchRoute(pathname, deps.manifest);
    const marketingAsset = match.routeId === 'marketing-assets';
    const head = request.method === 'HEAD';
    if (marketingAsset && request.method !== 'GET' && !head) {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
      });
    }
    const chosen = chooseOrigin(env, deps.manifest, match, request);
    const origin = chosen.url;
    // Web paths go to a flagged and bound family (vinext route table, then
    // OpenNext), else the bound fallback family; never to an HTTP origin.
    if (!origin) {
      const family =
        vinextFamilyTarget(request, env, deps.manifest.locales) ??
        webFamilyTarget(request, env, deps.manifest) ??
        webFallbackTarget(request, env);
      return family
        ? dispatchWebFamily(request, family, env)
        : plain(503, 'gateway web family unavailable');
    }

    if (hasAmbiguousOriginPath(request))
      return plain(400, 'invalid gateway forwarding URL');

    const reason = bypassReason(request, match);
    if (reason) {
      return proxy(
        () => originRequest(request, origin, env.PUBLIC_HOST, marketingAsset),
        origin,
        env,
        'BYPASS',
        { 'x-gateway-bypass': reason }
      );
    }

    const options = {
      respectOriginCacheControl:
        env.GATEWAY_RESPECT_ORIGIN_CACHE_CONTROL === 'true',
      preserveImmutable: marketingAsset,
    };
    const isPage = match.cache === 'page';
    let pageRequest: Request | undefined;
    try {
      if (isPage) pageRequest = originRequest(request, origin, env.PUBLIC_HOST);
    } catch {
      return plain(502, 'gateway origin unreachable');
    }
    // Only pages vary by the locale signals that survive the HTTP hop.
    const locale = pageRequest
      ? localeBucket(pageRequest, match, deps.manifest)
      : '-';
    const key = cacheKey(
      request,
      chosen.flagged ? `${locale}|marketing` : locale
    );
    const cache = await deps.cache();
    const nowMs = deps.now();

    const cached = await cache.match(new Request(key));
    const storedAt = Number(cached?.headers.get(STORED_AT));
    const state = Number.isFinite(storedAt)
      ? freshness(storedAt, nowMs)
      : 'expired';
    if (cached && state === 'hit') {
      return servedFromCache(cached, 'HIT', storedAt, nowMs, head, isPage);
    }
    const prepareOrigin = () =>
      pageRequest ??
      originRequest(request, origin, env.PUBLIC_HOST, marketingAsset);
    if (cached && state === 'stale') {
      // Only a GET revalidates: a HEAD answer has no body to store.
      if (request.method === 'GET') {
        const revalidate = refresh(
          prepareOrigin,
          origin,
          key,
          options,
          env.PUBLIC_HOST
        );
        if (ctx) ctx.waitUntil(revalidate);
        else await revalidate;
      }
      return servedFromCache(cached, 'STALE', storedAt, nowMs, head, isPage);
    }

    if (head) return proxy(prepareOrigin, origin, env, 'MISS');

    let response: Response;
    try {
      response = withPublicLink(
        await fetch(prepareOrigin(), NO_FOLLOW),
        origin,
        env.PUBLIC_HOST
      );
    } catch {
      return plain(502, 'gateway origin unreachable');
    }
    let decision: StoreDecision =
      request.method === 'GET'
        ? isStorable(response, options)
        : { store: false, reason: 'method' };
    let checkedBytes: ArrayBuffer | undefined;
    if (decision.store) {
      let checked: Awaited<ReturnType<typeof inspectAssetBody>>;
      try {
        checked = await inspectAssetBody(response);
      } catch {
        // The origin body failed before its first bytes.
        return plain(502, 'gateway origin unreachable');
      }
      response = checked.response;
      checkedBytes = checked.bytes;
      if (checked.problem) decision = { store: false, reason: checked.problem };
    }
    if (!decision.store) {
      const brokenBody =
        decision.reason === 'empty-body' ||
        decision.reason === 'truncated-body';
      const next = withGatewayHeader(response, 'BYPASS', {
        'x-gateway-bypass': decision.reason ?? 'not-storable',
        // A broken body must not be kept by the edge either.
        ...(brokenBody ? { 'cache-control': 'no-store' } : {}),
      });
      rewriteLocation(next, origin, env.PUBLIC_HOST);
      rewriteLinkHeader(next, origin, env.PUBLIC_HOST);
      return next;
    }
    // A body already read and checked is stored as is; otherwise the client
    // streams one branch and the entry is written from the other only once
    // its whole body is read and verified.
    const branch = checkedBytes ? response : response.clone();
    const put = (
      checkedBytes ? Promise.resolve(checkedBytes) : readStorableBody(branch)
    )
      .then((body) =>
        body
          ? cache.put(
              new Request(key),
              storedCopy(branch, body, nowMs, options.preserveImmutable)
            )
          : undefined
      )
      .catch(() => undefined);
    if (ctx) ctx.waitUntil(put);
    else await put;
    const out = withGatewayHeader(response, 'MISS');
    if (isPage) out.headers.set('cache-control', PAGE_CLIENT_CACHE_CONTROL);
    return out;
  }

  return async (request: Request, env: Env, ctx?: WaitUntil) => {
    const match = matchRoute(new URL(request.url).pathname, deps.manifest);
    const chosen = chooseOrigin(env, deps.manifest, match, request);
    const marketingOrigin = resolveOrigin(env, deps.manifest, 'marketing');
    const fromMarketing =
      marketingOrigin !== null && chosen.url?.origin === marketingOrigin.origin;
    const marketingPage =
      chosen.flagged &&
      match.flagOrigin === 'marketing' &&
      match.cache === 'page' &&
      (request.method === 'GET' || request.method === 'HEAD');
    const acceptance = isAcceptanceHost(request, env);
    return applyMarketingRobots(
      await handle(request, env, ctx),
      request,
      marketingPage ? 'marketing-page' : fromMarketing ? 'marketing' : 'origin',
      // The acceptance host stays out of search engines regardless of config.
      acceptance || env.TUTURUUU_NOINDEX === '1',
      fromMarketing && env.GATEWAY_MARKETING_LEGACY_ROBOTS === '1'
    );
  };
}

const handler = createHandler({
  cache: () =>
    (globalThis as unknown as { caches: { default: CacheLike } }).caches
      .default,
  now: () => Date.now(),
  manifest: defaultManifest,
});

export default {
  fetch(request: Request, env: Env, ctx: WaitUntil) {
    return withWorkerRequestLog(
      request,
      () => serviceWorkerScriptRefusal(request) ?? handler(request, env, ctx)
    );
  },
};
