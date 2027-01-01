import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import { requestWithAsciiHeaders } from '@tuturuuu/utils/worker-ascii-headers';
import {
  CSP_REPORT_PATH,
  collectDocumentSecurityReport,
} from '../core/document-security';
import { createFramablePathMatcher } from '@tuturuuu/utils/framable-paths';
import {
  applyOneOriginNoindex,
  decideOneOriginRequest,
  readOneOriginEnv,
} from '@tuturuuu/utils/one-origin-routing';
import { NextRequest } from 'next/dist/server/web/spec-extension/request';
import { forwardToCentralApi } from '../core/api-forward';
import { type AssetsBinding, fetchAsset } from '../core/assets';
import { type BasePath, createBasePath } from '../core/base-path';
import { createNonce } from '../core/csp';
import {
  assertMountIsolationConfig,
  hasAmbiguousSupabaseSession,
  isolateMountedRequest,
  reduceMountedSessionRequest,
  scopeMountedResponseCookies,
  stripMountedSupabaseWrites,
} from '../core/mount-isolation';
import {
  prepareIsolatedUpstreamRequest,
  stripClientAuthForCredentialedUpstream,
} from '../core/credentialed-upstream';
import {
  type BridgeEndpoint,
  dispatchEndpoint,
  matchEndpoint,
} from '../core/endpoints';
import {
  APP_BASE_HEADER,
  type AppMountConfig,
  resolveAppBase,
} from '../core/mounts';
import { classifyFunctionPathForBases } from '../core/function-path';
import { fromNextSourcePattern, matchRoute } from '../core/route-match';
import {
  publishWebApiOriginPolicy,
  publishWebApiRedirectPolicy,
} from '../core/web-api-origin-policy';
import {
  type BridgeDispatch,
  defaultProxyMatches,
  dispatchThroughProxy,
  type NextProxy,
} from '../next/proxy-bridge';
import { refuseSpeculativeRequest } from '../core/speculation-rules';
import type { BridgeRequestContext } from '../server/request-context';
import { admitMountedMutation, type BridgeCsrfOptions } from './csrf-admission';
import { prefixHtmlAssets } from './html-assets';
import { withLocalWebOrigin } from './local-web-origin';
import {
  isMountedLogoutPath,
  refuseCrossOriginMountedLogout,
  refuseMountedSessionMinting,
  stripMountedSessionWrites,
} from './mounted-session-guard';
import { refuseOtherOriginWrite } from './own-host-origin-check';

export type { AssetsBinding } from '../core/assets';
export {
  isolateMountedRequest,
  keepFirstLocaleCookie,
  scopeMountedResponseCookies,
} from '../core/mount-isolation';
export { admitMountedMutation } from './csrf-admission';
export { prefixHtmlAssets } from './html-assets';
export {
  isMountedForbiddenCookieName,
  isMountedLogoutPath,
  refuseCrossOriginMountedLogout,
  refuseMountedSessionMinting,
  stripMountedSessionWrites,
} from './mounted-session-guard';
export { refuseOtherOriginWrite } from './own-host-origin-check';

export interface BridgeHandlerOptions<Env, Ctx> {
  /** Where this artifact is served; the base is resolved per request. */
  mounts?: AppMountConfig;
  /** A fixed base (tests, single-mount apps); ignored when `mounts` is set. */
  basePath?: BasePath;
  /** The TanStack Start server entry (`@tanstack/react-start/server-entry`). */
  start: { fetch(request: Request): Promise<Response> | Response };
  /** The app's `proxy.ts` export. */
  proxy: NextProxy;
  /** Generated `route.ts` registry (app-relative patterns). */
  endpoints?: readonly BridgeEndpoint[];
  /** App-relative server-function base guarded by `functionProxy`. */
  functionBase?: string;
  /** Compiled Start `serverFns.base` (e.g. `/_serverFn`); served base-stripped. */
  serverFnBase?: string;
  functionProxy?: NextProxy;
  /** App-relative static paths served from ASSETS (besides `/assets/`). */
  publicAssets?: ReadonlySet<string>;
  assets: (env: Env) => AssetsBinding | undefined;
  /** Central Web API origin for unowned `/api/*` paths. */
  centralApiOrigin: (env: Env) => string;
  /** Validates every request and credentialed Web origin read; throws on refusal. */
  webApiOrigin?: (env: Env) => string;
  /**
   * Treats a redirect answer to a credentialed internal-api server call as an
   * error, so the caller's session never reaches another address.
   */
  refuseWebApiRedirects?: boolean;
  /**
   * Paths the central Web API owns ahead of the app's own routes (Next
   * `beforeFiles` rewrites). Accepts Next sources (`/api/v1/:wsId/x`) or
   * bracket patterns; matched against the app-relative path.
   */
  centralFirst?: readonly string[];
  /**
   * Picks the origin for one unowned `/api/*` request (e.g. Storefront sends
   * `/api/v1/inventory/**` to Inventory); `undefined` keeps
   * `centralApiOrigin`. The request still goes through the central forward:
   * base stripping, the loop guard and hop-by-hop header removal.
   */
  apiOrigin?: (
    request: NextRequest,
    context: { env: Env; path: string }
  ) => string | undefined;
  /** Overrides the unowned `/api/*` forwarder. */
  forwardApi?: (request: NextRequest, origin: string) => Promise<Response>;
  matches?: (pathname: string) => boolean;
  requestInit?: (initial: Request, headers: Headers) => RequestInit;
  observeNavigation?: BridgeRequestContext['observeNavigation'];
  waitUntil?: (ctx: Ctx) => (work: Promise<unknown>) => void;
  /**
   * Builds the `Content-Security-Policy` for a fresh per-response script
   * nonce (e.g. `defaultContentSecurityPolicy`). The nonce is in the request
   * context (`requestNonce()`); pass it to `createRouter({ ssr: { nonce } })`.
   * It also receives the request, the response and its app-relative path;
   * returning `null` keeps the response's own policy. Framable paths never
   * reach it (see `framablePaths`).
   */
  csp?: (
    nonce: string,
    context: { request: Request; response: Response; path: string }
  ) => string | null | undefined;
  /**
   * App-relative paths, beyond the platform's framable defaults
   * (`@tuturuuu/utils/framable-paths`, e.g. Web's uploaded WebGL builds),
   * whose upstream `Content-Security-Policy` passes through untouched.
   */
  framablePaths?: readonly RegExp[];
  /**
   * Same-origin admission for cookie-authenticated mutations on mounted
   * (apex) requests, before `proxy.ts`. Mounted requests are always enforced;
   * only `exemptions` is read for them. On the app's own host,
   * `TTR_ORIGIN_CHECK_<APP>` picks the mode (`off` when missing) and
   * `trustedOrigins` names the other pages that may write.
   */
  csrf?: BridgeCsrfOptions<Env>;
}

/**
 * The Worker `fetch` skeleton shared by bridged apps: base ownership, scoped
 * cookies, static assets, Next middleware, the endpoint registry, central API
 * forwarding and finally Start SSR at the browser-visible URL.
 */
export function createBridgeHandler<
  Env,
  Ctx extends { waitUntil(work: Promise<unknown>): void },
>(appOptions: BridgeHandlerOptions<Env, Ctx>) {
  const options = withLocalWebOrigin<Env, BridgeHandlerOptions<Env, Ctx>>(
    appOptions
  );
  const fixed = options.basePath ?? createBasePath({ app: 'root' });
  const centralFirst = (options.centralFirst ?? []).map(fromNextSourcePattern);
  const centralFirstPattern = (path: string) =>
    centralFirst.find((pattern) => {
      try {
        return matchRoute(pattern, path) !== null;
      } catch {
        return false;
      }
    });
  const isCentralFirst = (path: string) =>
    centralFirstPattern(path) !== undefined;
  const routePattern = (path: string) =>
    centralFirstPattern(path) ??
    matchEndpoint(options.endpoints ?? [], path)?.endpoint.pattern;
  const isolation = options.mounts?.isolation;
  if (isolation) assertMountIsolationConfig(isolation);
  const centralApiOrigin = options.webApiOrigin ?? options.centralApiOrigin;
  if (options.webApiOrigin) {
    const resolve = options.webApiOrigin;
    publishWebApiOriginPolicy((env) => resolve(env as Env));
  }
  publishWebApiRedirectPolicy(options.refuseWebApiRedirects === true);
  const publicAssets = options.publicAssets ?? new Set<string>();
  const isFramable = createFramablePathMatcher(options.framablePaths);
  const inBase = (path: string, prefix: string) =>
    path === prefix || path.startsWith(`${prefix}/`);
  const inFunctionBase = (path: string) =>
    !!options.functionBase && inBase(path, options.functionBase);
  const rootMatches = options.matches ?? defaultProxyMatches;
  const proxyAllMountedPaths = options.mounts?.proxyAllMountedPaths === true;
  /**
   * Whether a request runs the app's proxy (or function proxy). A server
   * function always does: its id is the first segment, so a trailing dotted
   * segment must not skip the session check. A mount with
   * `proxyAllMountedPaths` runs it on every non-asset path (assets are served
   * before this point); otherwise the app's matcher decides.
   */
  const proxyMatches =
    (mounted: boolean) =>
    (path: string): boolean =>
      (mounted && proxyAllMountedPaths) ||
      inFunctionBase(path) ||
      rootMatches(path);

  /**
   * The one-origin switch `TTR_ONE_ORIGIN_<APP>` (`off`/`shadow`/`on`, with
   * `TTR_ONE_ORIGIN_<APP>_REDIRECT_STATUS` `307`/`301`). It applies only once
   * the variable is set, so apps that have not started their cutover behave
   * exactly as before. Then the shared origin is refused while `off`, served
   * `noindex` while `shadow`, and canonical while `on`, when subdomain
   * navigations redirect to `https://<mount host><base><path>` (machine paths
   * never redirect).
   */
  function decideOneOrigin(incoming: Request, env: Env) {
    const mounts = options.mounts;
    const rootHost = mounts?.rootHosts[0];
    const mountHost = mounts?.mountHosts?.[0];
    if (!mounts || !rootHost || !mountHost || !mounts.basePath) return null;
    const vars = env as unknown as Record<string, unknown>;
    const key = `TTR_ONE_ORIGIN_${mounts.app.toUpperCase()}`;
    if (typeof vars[key] !== 'string') return null;
    return decideOneOriginRequest(incoming, {
      basePath: mounts.basePath,
      basePathReady: true,
      machinePathPrefixes: mounts.machinePathPrefixes,
      machinePaths: publicAssets,
      sharedOrigin: `https://${mountHost}`,
      subdomainOrigin: `https://${rootHost}`,
      ...readOneOriginEnv(vars, mounts.app),
    });
  }

  async function handleRequest(
    incoming: Request,
    env: Env,
    ctx: Ctx
  ): Promise<Response> {
    incoming = requestWithAsciiHeaders(incoming);
    const refusedSpeculation = refuseSpeculativeRequest(incoming, env);
    if (refusedSpeculation) return refusedSpeculation;
    const url = new URL(incoming.url);
    let base = fixed;
    if (options.mounts) {
      const mount = resolveAppBase(url, options.mounts);
      if (!mount) return new Response('Not Found', { status: 404 });
      base = createBasePath({
        app: options.mounts.app,
        basePath: mount.basePath,
      });
    }
    const appPath = base.strip(url.pathname);
    if (appPath === null) return new Response('Not Found', { status: 404 });
    // Server functions are reached only by their canonical path.
    if (
      classifyFunctionPathForBases(appPath, [
        options.functionBase,
        options.serverFnBase,
      ]) === 'noncanonical'
    )
      return new Response('Not Found', { status: 404 });
    if (options.csp && appPath === CSP_REPORT_PATH)
      return collectDocumentSecurityReport(incoming);
    // The mount header is bridge-owned: never trust a client-sent copy.
    const headers = new Headers(incoming.headers);
    headers.delete(APP_BASE_HEADER);
    if (!base.isRoot) headers.set(APP_BASE_HEADER, base.basePath);
    // Reduce or isolate mounted cookies; admission reads incoming headers.
    const isolated = !base.isRoot && isolation ? isolation : undefined;
    const request = base.isRoot
      ? new Request(incoming, { headers })
      : isolated
        ? isolateMountedRequest(new Request(incoming, { headers }), isolated)
        : reduceMountedSessionRequest(new Request(incoming, { headers }));
    // Refuse per-app session minting/refresh on a mounted app.
    if (!base.isRoot) {
      const refused = refuseMountedSessionMinting(appPath);
      if (refused) return refused;
    }
    // Enforce same-origin mutation admission on shared-origin mounts.
    if (!base.isRoot) {
      // Duplicate session cookies on a mutation could resolve to different
      // users in the bridge and in app code.
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(incoming.method) &&
        hasAmbiguousSupabaseSession(incoming.headers.get('cookie'))
      )
        return new Response('Ambiguous session', {
          status: 400,
          headers: { 'Cache-Control': 'no-store' },
        });
      const refused = admitMountedMutation({
        appPath,
        exemptions: options.csrf?.exemptions,
        mode: 'enforce',
        request: incoming,
      });
      if (refused) return refused;
      if (isMountedLogoutPath(appPath)) {
        const refusedLogout = refuseCrossOriginMountedLogout(incoming);
        if (refusedLogout) return refusedLogout;
      }
    }
    if (base.isRoot && options.mounts) {
      const refused = refuseOtherOriginWrite({
        app: options.mounts.app,
        appPath,
        env,
        exemptions: options.csrf?.exemptions,
        request: incoming,
        routePattern,
        trustedOrigins: options.csrf?.trustedOrigins,
      });
      if (refused) return refused;
    }
    const nonce = options.csp ? createNonce() : undefined;
    let response: Response;
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      (appPath.startsWith('/assets/') || publicAssets.has(appPath))
    ) {
      const assets = options.assets(env);
      if (!assets) throw new Error('Assets binding is unavailable');
      response = await fetchAsset(
        assets,
        base.stripRequest(request) ?? request
      );
    } else {
      const dispatch: BridgeDispatch = async (forwarded) => {
        const pathname = forwarded.nextUrl.pathname;
        // A mounted app signs out through Web: one global logout of the
        // shared session, never an app-local cookie clear.
        const central =
          isCentralFirst(pathname) ||
          (!base.isRoot && isMountedLogoutPath(pathname));
        const endpoint =
          options.endpoints && !central
            ? await dispatchEndpoint(options.endpoints, forwarded, {
                pathname,
              })
            : null;
        if (endpoint) return endpoint;
        if (central || pathname === '/api' || pathname.startsWith('/api/')) {
          const centralOrigin = centralApiOrigin(env);
          const origin =
            options.apiOrigin?.(forwarded, { env, path: pathname }) ??
            centralOrigin;
          // Admitted central logout keeps original session chunks for clearing.
          if (
            isolated &&
            origin === centralOrigin &&
            isMountedLogoutPath(pathname)
          ) {
            const headers = new Headers(forwarded.headers);
            const cookie = incoming.headers.get('cookie');
            if (cookie) headers.set('cookie', cookie);
            else headers.delete('cookie');
            forwarded = new NextRequest(forwarded, { headers });
          }
          const upstream = prepareIsolatedUpstreamRequest(forwarded, {
            origin,
            centralOrigin,
            isolated,
            env,
            incomingAuth: incoming.headers.get('authorization'),
          });
          if (options.forwardApi) return options.forwardApi(upstream, origin);
          // The central API sees the app-relative path, never the base.
          return forwardToCentralApi(
            base.stripRequest(upstream) ?? upstream,
            origin,
            // Under a mount the app owns only its base; at a host root it
            // owns every path, so a same-origin central API is a loop.
            { ownsPath: (path) => base.isRoot || base.owns(path) }
          );
        }
        // Server functions are compiled against the root base; pages hydrate
        // the browser-visible URL (router basepath), not a middleware rewrite.
        if (options.serverFnBase && inBase(pathname, options.serverFnBase))
          return options.start.fetch(base.stripRequest(forwarded) ?? forwarded);
        const page = await options.start.fetch(
          new Request(request.url, forwarded)
        );
        return prefixHtmlAssets(page, url, base.basePath, publicAssets);
      };
      const proxyRequest = stripClientAuthForCredentialedUpstream(request, {
        isolated,
        appPath,
        env,
        apiOrigin: options.apiOrigin,
        centralOrigin: () => centralApiOrigin(env),
      });
      response = await dispatchThroughProxy({
        request: proxyRequest,
        proxy:
          options.functionProxy && inFunctionBase(appPath)
            ? options.functionProxy
            : options.proxy,
        dispatch,
        basePath: base.basePath,
        waitUntil: options.waitUntil
          ? options.waitUntil(ctx)
          : (work) => ctx.waitUntil(work),
        cloudflare: { env, ctx },
        observeNavigation: options.observeNavigation,
        matches: proxyMatches(!base.isRoot),
        requestInit: options.requestInit,
        rewriteOrigins: [centralApiOrigin(env)],
        nonce,
      });
    }
    const finalized = base.finalizeResponse(response);
    const final = base.isRoot
      ? finalized
      : isolated
        ? scopeMountedResponseCookies(
            stripMountedSessionWrites(finalized),
            base.basePath,
            isolated,
            isMountedLogoutPath(appPath)
          )
        : stripMountedSupabaseWrites(
            stripMountedSessionWrites(finalized),
            isMountedLogoutPath(appPath)
          );
    if (!nonce || !options.csp) return final;
    // A framable path's upstream policy (Web's `sandbox` CSP for uploaded
    // WebGL builds) must reach the browser untouched, or the uploaded
    // scripts run unsandboxed on the app origin.
    if (isFramable(appPath)) return final;
    // A response that already carries a policy keeps it: HTML forwarded from
    // Web (CLI copy-token, SAML post-response, unsubscribe) or an endpoint's
    // own CSP is never replaced by the app's page policy. Framing still fails
    // closed: when that policy sets no frame-ancestors, a second policy denies
    // framing (browsers enforce every policy). A forwarded frame-ancestors
    // value is left as sent.
    const forwarded = final.headers.get('Content-Security-Policy');
    if (forwarded !== null) {
      if (setsFrameAncestors(forwarded)) return final;
      const denied = new Response(final.body, final);
      denied.headers.append(
        'Content-Security-Policy',
        "frame-ancestors 'none'"
      );
      return denied;
    }
    // The policy callback is app code: on a mount it sees the reduced
    // request, and a header copy it cannot use to add cookies back.
    const policy = options.csp(nonce, {
      request: base.isRoot ? incoming : request,
      response: base.isRoot
        ? final
        : new Response(null, {
            status: final.status === 101 ? 200 : final.status,
            headers: final.headers,
          }),
      path: appPath,
    });
    if (policy == null) return final;
    const secured = new Response(final.body, final);
    secured.headers.set('Content-Security-Policy', policy);
    return secured;
  }

  return async function handle(
    incoming: Request,
    env: Env,
    ctx: Ctx
  ): Promise<Response> {
    try {
      options.webApiOrigin?.(env);
      const oneOrigin = decideOneOrigin(incoming, env);
      if (oneOrigin && oneOrigin.action !== 'serve') return oneOrigin.response;
      const response = await handleRequest(incoming, env, ctx);
      return oneOrigin?.noindex ? applyOneOriginNoindex(response) : response;
    } catch (error) {
      // A failure in the proxy, an endpoint or Start still answers through
      // the app's response policy (no-store, robots, framing), never with
      // its details.
      console.error(
        '[start-bridge] request failed',
        safeErrorFields(error, { message: true })
      );
      return bridgeErrorResponse();
    }
  };
}

/**
 * Whether a Content-Security-Policy header value (one policy, or several
 * joined with commas) sets the frame-ancestors directive.
 */
function setsFrameAncestors(value: string) {
  return value
    .split(/[;,]/u)
    .some((directive) => /^frame-ancestors(?:\s|$)/iu.test(directive.trim()));
}

/** The bridge's own failure response: generic text, never error details. */
export function bridgeErrorResponse() {
  return new Response('Internal Server Error', {
    status: 500,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
}
