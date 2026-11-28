import { createApiPathAdmission } from './api-path-admission';
import { acceptanceRobots, isAcceptanceHost } from './acceptance-host';
import { lmsRedirectDestination } from './lms-redirect';
import { mastermindRedirect } from './mastermind-redirect';
import { isWebOwnedMountPath } from './mount-web-paths';
import { withOriginAuth } from './origin-ip-proof';
import { serviceWorkerScriptRefusal } from './service-worker-scripts';
import {
  HOP_HEADER,
  isMountedClientForwardingHeader,
} from './forwarding-headers';
import { applyMarketingRobots } from './marketing-robots';
import { isScannerProbe, scannerProbeResponse } from './scanner-probe';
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
  /** Hostname of the staging acceptance gateway, kept out of search engines. */
  GATEWAY_ACCEPTANCE_HOST?: string;
  /**
   * Worker secret (at least 32 characters) shared with Web's
   * `TRUSTED_PROXY=cloudflare-origin`: signs the visitor's `cf-connecting-ip`
   * into `x-tuturuuu-origin-auth` on web family requests.
   */
  TRUSTED_PROXY_ORIGIN_SECRET?: string;
  [name: string]: string | ServiceBinding | undefined;
}

/** A Worker service binding. */
export interface ServiceBinding {
  fetch(request: Request): Promise<Response>;
}

const MOUNT_PATH_PATTERN = /^\/[a-z][a-z0-9-]*$/u;

/** The service binding admitted for this public-host path, if any. */
export function mountedAppBinding(
  request: Request,
  env: Env
): ServiceBinding | null {
  const url = new URL(request.url);
  // Fail closed: without a configured public host nothing mounts.
  if (!env.PUBLIC_HOST || url.host !== env.PUBLIC_HOST) return null;
  const { pathname } = url;
  const mount = `/${pathname.split('/')[1] ?? ''}`;
  if (!MOUNT_PATH_PATTERN.test(mount) || mount === '/api') return null;
  if (isWebOwnedMountPath(pathname)) return null;
  const listed = (env.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim());
  const admitted =
    pathname === mount ? listed.includes(mount) : listed.includes(`${mount}/*`);
  if (!admitted) return null;
  const name = `MOUNT_${mount.slice(1).replace(/-/gu, '_').toUpperCase()}`;
  const binding = env[name];
  return binding &&
    typeof binding === 'object' &&
    typeof binding.fetch === 'function'
    ? binding
    : null;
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

/**
 * Client-supplied forwarding, rewrite and framework-internal headers never
 * reach a mounted app, and the gateway synthesizes none: a mounted app takes
 * its public origin from trusted configuration. A clean request keeps its
 * identity; otherwise one copy carries the same URL, method, redirect mode and
 * unbuffered body with the cleaned headers. The edge-set `cf-connecting-ip`
 * passes through.
 */
function mountedRequest(request: Request, pathname: string): Request {
  const headers = new Headers(request.headers);
  let changed = false;
  for (const name of request.headers.keys()) {
    if (isMountedClientForwardingHeader(name, pathname)) {
      headers.delete(name);
      changed = true;
    }
  }
  return changed ? new Request(request, { headers }) : request;
}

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

const FORWARDED_HOST = 'x-forwarded-host';
const FORWARDED_PROTO = 'x-forwarded-proto';

/**
 * The origin request. Client-supplied X-Forwarded-Host/-Proto never reach the
 * origin: the gateway states the public host itself, so an origin that trusts
 * these headers (the marketing Worker) builds public URLs, never spoofed ones.
 * A client-sent origin proof never passes: only web families receive one.
 */
function originRequest(
  request: Request,
  origin: URL,
  publicHost: string | undefined
) {
  const incoming = new URL(request.url);
  const target = new URL(`${incoming.pathname}${incoming.search}`, origin);
  const outgoing = new Request(target, request);
  outgoing.headers.set(HOP_HEADER, '1');
  for (const name of [...outgoing.headers.keys()]) {
    if (name.toLowerCase().startsWith('x-vercel-'))
      outgoing.headers.delete(name);
  }
  withOriginAuth(outgoing.headers, null);
  outgoing.headers.delete(FORWARDED_HOST);
  outgoing.headers.delete(FORWARDED_PROTO);
  if (publicHost) {
    outgoing.headers.set(FORWARDED_HOST, publicHost);
    outgoing.headers.set(FORWARDED_PROTO, 'https');
  }
  return outgoing;
}

const NO_FOLLOW = { redirect: 'manual' } as const;

/** Maps origin-host URLs in a Link header (hreflang alternates) to the public host. */
/** A copy of the response whose Link header names the public host. */
function withPublicLink(
  response: Response,
  origin: URL,
  publicHost: string | undefined
) {
  const copy = new Response(response.body, response);
  rewriteLinkHeader(copy, origin, publicHost);
  return copy;
}

export function rewriteLinkHeader(
  response: Response,
  origin: URL,
  publicHost: string | undefined
) {
  const link = response.headers.get('link');
  if (!link || !publicHost) return;
  const escaped = origin.host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rewritten = link.replace(
    new RegExp(`https?://${escaped}`, 'gi'),
    `https://${publicHost}`
  );
  if (rewritten !== link) response.headers.set('link', rewritten);
}

/**
 * Absolute origin-host URLs carried in a public-host Location's query (for
 * example the sign-in `returnUrl`) point at the public host instead. Only
 * top-level parameters whose whole value is an origin-host URL change.
 */
function rewriteOriginQueryUrls(target: URL, origin: URL, publicHost: string) {
  const raw = target.search.slice(1);
  if (!raw) return false;
  let changed = false;
  // Only the changed parameter is re-encoded; every other byte of the query
  // (sibling encodings, signatures, duplicate keys, order) is kept verbatim.
  const segments = raw.split('&').map((segment) => {
    const equals = segment.indexOf('=');
    if (equals < 0) return segment;
    let value: string;
    try {
      value = decodeURIComponent(segment.slice(equals + 1).replace(/\+/g, ' '));
    } catch {
      return segment;
    }
    let nested: URL;
    try {
      nested = new URL(value);
    } catch {
      return segment;
    }
    if (nested.host !== origin.host) return segment;
    nested.protocol = 'https:';
    nested.host = publicHost;
    changed = true;
    return `${segment.slice(0, equals + 1)}${encodeURIComponent(nested.toString())}`;
  });
  if (changed) target.search = `?${segments.join('&')}`;
  return changed;
}

/** Maps an origin-host Location (and origin-host URLs in its query) to the public host. */
export function rewriteLocation(
  response: Response,
  origin: URL,
  publicHost: string | undefined
) {
  const location = response.headers.get('location');
  if (
    !location ||
    !publicHost ||
    response.status < 300 ||
    response.status > 399
  ) {
    return;
  }
  let target: URL;
  let relative = false;
  try {
    target = new URL(location);
  } catch {
    // A relative Location resolves against the public host; only its query
    // can still name the origin host.
    try {
      target = new URL(location, `https://${publicHost}`);
      relative = true;
    } catch {
      return;
    }
  }
  let changed = false;
  if (!relative && target.host === origin.host) {
    target.protocol = 'https:';
    target.host = publicHost;
    changed = true;
  }
  if (
    target.host === publicHost &&
    rewriteOriginQueryUrls(target, origin, publicHost)
  ) {
    changed = true;
  }
  if (!changed) return;
  response.headers.set(
    'location',
    relative
      ? `${target.pathname}${target.search}${target.hash}`
      : target.toString()
  );
}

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
  request: Request,
  origin: URL,
  env: Env,
  state: string,
  extra: Record<string, string> = {}
) {
  let response: Response;
  try {
    response = await fetch(
      originRequest(request, origin, env.PUBLIC_HOST),
      NO_FOLLOW
    );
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
  nowMs: number,
  preserveImmutable: boolean
) {
  const copy = new Response(response.body, response);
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
    request: Request,
    origin: URL,
    key: string,
    options: {
      respectOriginCacheControl: boolean;
      preserveImmutable: boolean;
    },
    publicHost: string | undefined,
    isPage: boolean
  ) {
    try {
      let response = withPublicLink(
        await fetch(originRequest(request, origin, publicHost), NO_FOLLOW),
        origin,
        publicHost
      );
      if (!isStorable(response, options).store) {
        await response.body?.cancel();
        return;
      }
      if (!isPage) {
        const checked = await inspectAssetBody(response);
        if (checked.problem) {
          await checked.response.body?.cancel();
          return;
        }
        response = checked.response;
      }
      await (
        await deps.cache()
      ).put(
        new Request(key),
        storedCopy(response, deps.now(), options.preserveImmutable)
      );
    } catch {
      // A failed refresh leaves the stale entry for the next attempt.
    }
  }

  const admitApiPath = createApiPathAdmission(deps.now);

  async function handle(request: Request, env: Env, ctx?: WaitUntil) {
    if (request.headers.has(HOP_HEADER)) {
      return plain(508, 'gateway loop detected');
    }
    const robots = acceptanceRobots(request, env);
    if (robots) return robots;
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
    const { pathname } = new URL(request.url);
    const financeLocale = /^\/(en|vi)\/finance\/?$/u.exec(pathname)?.[1];
    if (
      financeLocale &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      const url = new URL(request.url);
      url.pathname = `/finance/${financeLocale}`;
      if (mountedAppBinding(new Request(url), env)) {
        return new Response(null, {
          status: 307,
          headers: { Location: url.href, 'Cache-Control': 'no-store' },
        });
      }
    }
    // Admitted mounts precede the Web manifest and cache.
    const mounted = mountedAppBinding(request, env);
    if (mounted) {
      try {
        const response = await mounted.fetch(mountedRequest(request, pathname));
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

    const reason = bypassReason(request, match);
    if (reason) {
      return proxy(request, origin, env, 'BYPASS', {
        'x-gateway-bypass': reason,
      });
    }

    const options = {
      respectOriginCacheControl:
        env.GATEWAY_RESPECT_ORIGIN_CACHE_CONTROL === 'true',
      preserveImmutable: match.routeId === 'marketing-assets',
    };
    const isPage = match.cache === 'page';
    const head = request.method === 'HEAD';
    const locale = localeBucket(request, match, deps.manifest);
    const key = cacheKey(
      request,
      chosen.flagged ? `${locale}|marketing` : locale
    );
    const cache = await deps.cache();
    const nowMs = deps.now();

    const cached = await cache.match(new Request(key));
    if (cached) {
      const storedAt = Number(cached.headers.get(STORED_AT));
      const state = Number.isFinite(storedAt)
        ? freshness(storedAt, nowMs)
        : 'expired';
      if (state === 'hit') {
        return servedFromCache(cached, 'HIT', storedAt, nowMs, head, isPage);
      }
      if (state === 'stale') {
        const revalidate = refresh(
          new Request(request),
          origin,
          key,
          options,
          env.PUBLIC_HOST,
          isPage
        );
        if (ctx) ctx.waitUntil(revalidate);
        else await revalidate;
        return servedFromCache(cached, 'STALE', storedAt, nowMs, head, isPage);
      }
    }

    if (head) return proxy(request, origin, env, 'MISS');

    let response: Response;
    try {
      response = withPublicLink(
        await fetch(originRequest(request, origin, env.PUBLIC_HOST), NO_FOLLOW),
        origin,
        env.PUBLIC_HOST
      );
    } catch {
      return plain(502, 'gateway origin unreachable');
    }
    let decision: StoreDecision = isStorable(response, options);
    if (decision.store && !isPage) {
      const checked = await inspectAssetBody(response);
      response = checked.response;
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
    const put = cache.put(
      new Request(key),
      storedCopy(response.clone(), nowMs, options.preserveImmutable)
    );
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
    return serviceWorkerScriptRefusal(request) ?? handler(request, env, ctx);
  },
};
