import { retarget } from '@tuturuuu/start-bridge/base-path';
import { createNonce } from '@tuturuuu/start-bridge/csp';
import { matchEndpoint } from '@tuturuuu/start-bridge/endpoints';
import { classifyFunctionPathForBases } from '@tuturuuu/start-bridge/function-path';
import { APP_BASE_HEADER } from '@tuturuuu/start-bridge/mounts';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { matchRoute } from '@tuturuuu/start-bridge/route-match';
import {
  admitMountedMutation,
  isolateMountedRequest,
  refuseMountedSessionMinting,
  refuseOtherOriginWrite,
  scopeMountedResponseCookies,
} from '@tuturuuu/start-bridge/start/handler';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';
import { workerBuildInfo } from '@tuturuuu/utils/worker-build-info';
import { withWorkerRequestLog } from '@tuturuuu/utils/worker-request-log';
import {
  isCalendarOAuthCallbackHead,
  openCalendarOAuthReturn,
} from '../lib/calendar/calendar-oauth-return';
import { nativeCallbackProvider } from '../lib/calendar/native-return';
import { isCalendarApexMountUrl } from '../lib/calendar-mount-hosts';
import { proxy } from '../proxy';
import { beforeLocalApiOwner, forwardToOwner } from './api-owner-routing';
import {
  calendarEndpoints,
  dispatchCalendarEndpoint,
} from './api-registry.server';
import { registerCalendarServerApiPaths } from './calendar-api-server';
import { calendarBase, calendarMounts } from './calendar-mount';
import { isCalendarStagingArtifact } from './deployment-profile';
import { legacyHostResponse } from './legacy-host';
import { calendarOneOriginMode } from './one-origin';
import {
  CALENDAR_FUNCTION_BASE,
  CALENDAR_LEGACY_FUNCTION_BASE,
} from './native-function-config';
import { configureCalendarAbuseGuard } from './abuse-guard';
import { nativeFunctionProxy } from './native-function-proxy';
import { dispatchThroughCalendarProxy } from './proxy-bridge';
import { publicAssets } from './public-assets';
import { requestInit } from './request-init';
import {
  type CalendarTelemetryPort,
  createCalendarTelemetryPort,
} from './request-telemetry.server';
import { applyCalendarResponsePolicy } from './response-policy';
import { reportCalendarSsrError } from './ssr-diagnostics';
import { denyWithoutStagingAccess, fetchOwner } from './staging-access';
import { resolveCalendarTasksOrigin } from './tasks-origin';
import type {
  CalendarExecutionContext,
  CalendarWorkerEnvironment,
} from './worker-contract';

registerCalendarServerApiPaths();
const start = createBridgeStartHandler();
const mountedCookies = {
  ownedCookies: [
    'NEXT_LOCALE',
    'calendar-plan-panel',
    'sidebar-behavior',
    'sidebar-behavior-updated-at',
    'sidebar-collapsed',
    'sidebar-size',
  ],
};
const MICROSOFT_START = '/api/v1/calendar/auth/microsoft';
const providerHandoffs = [
  '/api/v1/calendar/auth/microsoft',
  '/api/v1/calendar/auth/microsoft/callback',
];

export function fetchCalendarRequest(
  request: Request,
  env: CalendarWorkerEnvironment,
  ctx: CalendarExecutionContext
): Promise<Response> {
  return withWorkerRequestLog(request, () =>
    handleCalendarRequest(request, env, ctx)
  );
}

export async function handleCalendarRequest(
  request: Request,
  env: CalendarWorkerEnvironment,
  ctx: CalendarExecutionContext,
  telemetry?: CalendarTelemetryPort
): Promise<Response> {
  // Install the RPC guard binding before the proxy reads any guard family.
  configureCalendarAbuseGuard(env);
  const nonce = createNonce();
  try {
    const url = new URL(request.url);
    const base = calendarBase(url);
    const appPath = base?.strip(url.pathname);
    if (
      appPath &&
      nativeCallbackProvider(request.method, appPath, url.searchParams)
    ) {
      // Remove ambient credentials before the mount or request context parses them.
      const headers = new Headers(request.headers);
      headers.delete('cookie');
      headers.delete('authorization');
      request = new Request(request, { headers });
    }
    const page =
      base && appPath ? openCalendarOAuthReturn(request, appPath, base) : null;
    // A refusal at the entrance (mount off, staging access) stays as it is.
    let admitted = false;
    let answer = await dispatchCalendarRequest(
      page?.request ?? request,
      env,
      ctx,
      nonce,
      () => {
        admitted = true;
      },
      telemetry
    );
    const connecting = admitted ? page : null;
    // Session and assurance refusals can originate before route dispatch.
    if (
      admitted &&
      request.method === 'POST' &&
      (appPath === '/api/v1/calendar/auth/native/start' ||
        appPath === '/api/v1/calendar/auth/native/finish') &&
      ([401, 403, 413, 429].includes(answer.status) || answer.status >= 500)
    ) {
      const headers = new Headers(answer.headers);
      headers.delete('content-length');
      headers.set('content-type', 'application/json');
      answer = Response.json(
        {
          code:
            answer.status >= 500 || answer.status === 429
              ? 'provider_unavailable'
              : 'forbidden',
        },
        { status: answer.status, headers }
      );
    }
    const response = await applyCalendarResponsePolicy(
      request,
      connecting?.settle(answer) ?? answer,
      nonce
    );
    const scoped =
      base && !base.isRoot
        ? scopeMountedResponseCookies(response, base.basePath, mountedCookies)
        : response;
    return connecting?.finish(scoped) ?? scoped;
  } catch (error) {
    reportCalendarSsrError(error, 'handler');
    throw error;
  }
}

async function dispatchCalendarRequest(
  request: Request,
  env: CalendarWorkerEnvironment,
  ctx: CalendarExecutionContext,
  nonce: string,
  onAdmitted: () => void,
  telemetry?: CalendarTelemetryPort
): Promise<Response> {
  const legacy = legacyHostResponse(request, env);
  if (legacy) return legacy;
  const url = new URL(request.url);
  // The apex mount is admitted only in shadow (this release) and on (later).
  // Off refuses it, matching Mail, so an unset variable cannot publish /calendar.
  if (
    !isCalendarStagingArtifact() &&
    calendarOneOriginMode(env) === 'off' &&
    isCalendarApexMountUrl(url, '/calendar')
  ) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  const base = calendarBase(url);
  const appPath = base?.strip(url.pathname);
  if (!base || appPath == null)
    return new Response('Not Found', { status: 404 });
  let path = appPath;
  // Server functions are reached only by their canonical path, and always
  // through the function proxy.
  const functionPath = classifyFunctionPathForBases(path, [
    CALENDAR_FUNCTION_BASE,
    CALENDAR_LEGACY_FUNCTION_BASE,
  ]);
  if (functionPath === 'noncanonical')
    return new Response('Not Found', { status: 404 });
  const denied = await denyWithoutStagingAccess(request, env);
  if (denied) return denied;
  onAdmitted();
  if (isCalendarOAuthCallbackHead(request.method, appPath))
    return new Response(null, {
      status: 405,
      headers: { Allow: 'GET', 'Cache-Control': 'no-store' },
    });
  if (!base.isRoot) {
    if (
      refuseMountedSessionMinting(path) ||
      matchRoute('/api/auth/logout', path)
    )
      return Response.json(
        { error: 'The shared session is managed by Web' },
        { status: 409 }
      );
    if (providerHandoffs.some((pattern) => matchRoute(pattern, appPath))) {
      const host = calendarMounts.rootHosts[0];
      // Start the document flow on the registered callback host so its
      // HttpOnly PKCE state stays there throughout the Microsoft handoff.
      if (
        host &&
        request.method === 'GET' &&
        matchRoute(MICROSOFT_START, appPath) &&
        url.searchParams.get('navigation') === '1'
      ) {
        const target = new URL(MICROSOFT_START, `https://${host}`);
        for (const name of ['wsId', 'accountId', 'reconnect', 'navigation']) {
          const value = url.searchParams.get(name);
          if (value !== null) target.searchParams.set(name, value);
        }
        return new Response(null, {
          status: 307,
          headers: { Location: target.href, 'Cache-Control': 'no-store' },
        });
      }
      return Response.json(
        { error: 'Calendar provider sign-in uses calendar.tuturuuu.com' },
        { status: 409, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const rejected = admitMountedMutation({
      appPath: path,
      mode: 'enforce',
      request,
    });
    if (rejected) return rejected;
    request = isolateMountedRequest(request, mountedCookies);
  } else {
    const rejected = refuseOtherOriginWrite({
      app: 'calendar',
      appPath: path,
      env,
      request,
      routePattern: (value) =>
        matchEndpoint(calendarEndpoints, value)?.endpoint.pattern,
    });
    if (rejected) return rejected;
  }
  if (
    path === CALENDAR_LEGACY_FUNCTION_BASE ||
    path.startsWith(`${CALENDAR_LEGACY_FUNCTION_BASE}/`)
  ) {
    path = `${CALENDAR_FUNCTION_BASE}${path.slice(CALENDAR_LEGACY_FUNCTION_BASE.length)}`;
    url.pathname = base.withBase(path);
    request = retarget(request, url);
  }
  const headers = new Headers(request.headers);
  headers.delete(APP_BASE_HEADER);
  if (!base.isRoot) headers.set(APP_BASE_HEADER, base.basePath);
  if (!base.isRoot || request.headers.has(APP_BASE_HEADER))
    request = new Request(request, { headers });
  if (path === '/api/build-info') {
    const identity = workerBuildInfo(
      base.stripRequest(request) ?? request,
      'calendar'
    );
    if (identity) return identity;
  }
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    (path.startsWith('/assets/') ||
      path === '/serwist/sw.js' ||
      publicAssets.has(path))
  ) {
    return env.ASSETS.fetch(base.stripRequest(request) ?? request).then(
      (response) => {
        if (path !== '/serwist/sw.js') return response;
        const headers = new Headers(response.headers);
        headers.set(
          'Service-Worker-Allowed',
          base.isRoot ? '/' : `${base.basePath}/`
        );
        headers.set('Cache-Control', 'no-cache');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }
    );
  }
  return base.finalizeResponse(
    await withBridgeRequest(
      { request, appBase: base.basePath, nonce },
      async () =>
        dispatchThroughCalendarProxy({
          request,
          alwaysProxy: functionPath === 'function',
          proxy: functionPath === 'function' ? nativeFunctionProxy : proxy,
          waitUntil: (work) => ctx.waitUntil(work),
          cloudflare: { env, ctx },
          telemetry:
            telemetry ??
            (await createCalendarTelemetryPort((work) => ctx.waitUntil(work))),
          dispatch: async (forwarded) => {
            const owner = beforeLocalApiOwner(forwarded.nextUrl.pathname);
            if (owner) {
              const origin =
                owner === 'web'
                  ? resolveTuturuuuWebAppUrl()
                  : resolveCalendarTasksOrigin();
              if (!origin)
                return Response.json(
                  { error: 'Tasks is not configured for this deployment' },
                  { status: 503, headers: { 'cache-control': 'no-store' } }
                );
              return fetchOwner(
                forwardToOwner(
                  base.stripRequest(forwarded) ?? forwarded,
                  origin
                ),
                env
              );
            }
            const endpoint = await dispatchCalendarEndpoint(forwarded);
            if (endpoint) return endpoint;
            if (forwarded.nextUrl.pathname.startsWith('/api/')) {
              if (!base.isRoot)
                return new Response('Not Found', { status: 404 });
              return fetchOwner(
                forwardToOwner(forwarded, resolveTuturuuuWebAppUrl()),
                env
              );
            }
            if (
              forwarded.nextUrl.pathname === CALENDAR_FUNCTION_BASE ||
              forwarded.nextUrl.pathname.startsWith(
                `${CALENDAR_FUNCTION_BASE}/`
              )
            )
              return start.fetch(base.stripRequest(forwarded) ?? forwarded);
            return start.fetch(
              new Request(request.url, requestInit(forwarded))
            );
          },
        })
    )
  );
}
