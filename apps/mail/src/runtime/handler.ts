import { forwardToCentralApi } from '@tuturuuu/start-bridge/api-forward';
import { retarget } from '@tuturuuu/start-bridge/base-path';
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { bridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { matchRoute } from '@tuturuuu/start-bridge/route-match';
import { runtimeAppBase } from '@tuturuuu/start-bridge/start/base-path';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import {
  type AnalyticsEngineWriter,
  readCountry,
} from '@tuturuuu/utils/app-switch-rum';
import {
  createAppSwitchWriteBudget,
  handleAppSwitchBeacon,
} from '@tuturuuu/utils/app-switch-rum-ingest';
import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';
import {
  applyOneOriginNoindex,
  decideOneOriginRequest,
} from '@tuturuuu/utils/one-origin-routing';
import { signedInLoaderTiming } from '@tuturuuu/utils/signed-in-loader-timing';
import { workerBuildInfo } from '@tuturuuu/utils/worker-build-info';
import { proxy } from '../proxy';
import { configureMailAbuseGuard } from './abuse-guard';
import { endpoints } from './api-registry.bridge.gen';
import { isMailStagingArtifact } from './deployment-profile';
import { MAIL_FUNCTION_BASE } from './mail-api-policy';
import { registerMailServerApiPaths } from './mail-api-server';
import { isOwnMailHost, mailAppPath, mailMounts } from './mail-mount';
import { prepareMailFunctionRequest } from './native-function-body';
import { nativeFunctionProxy } from './native-function-proxy';
import { mailOneOriginConfig } from './one-origin';
import { proxyMatches } from './proxy-bridge';
import { publicAssets } from './public-assets';
import { applyMailResponsePolicy } from './response-policy';
import { applyMailDocumentHeaders } from './security-profile';
import { denyWithoutStagingAccess, fetchOwner } from './staging-access';
import type { MailExecutionContext, MailRuntimeEnv } from './worker-contract';

registerMailServerApiPaths();

const dispatch = createBridgeHandler<MailRuntimeEnv, MailExecutionContext>({
  mounts: mailMounts,
  start: createBridgeStartHandler(),
  serverFnBase: MAIL_FUNCTION_BASE,
  proxy: (request) => {
    const context = bridgeRequest();
    return signedInLoaderTiming(
      context.request,
      context.responseHeaders
    ).measure('proxy', () => proxy(request));
  },
  endpoints,
  functionBase: MAIL_FUNCTION_BASE,
  functionProxy: nativeFunctionProxy,
  publicAssets,
  assets: (env) => env.ASSETS,
  centralApiOrigin: () => resolveTuturuuuWebAppUrl(),
  forwardApi: (request, origin) => {
    if (runtimeAppBase())
      return Promise.resolve(new Response('Not Found', { status: 404 }));
    // Web auth callbacks use the original serving host; overwrite client-supplied forwarding headers.
    const url = new URL(request.url);
    return forwardToCentralApi(request, origin, {
      setHeaders: {
        'x-forwarded-host': url.host,
        'x-forwarded-proto': url.protocol.slice(0, -1),
      },
      // Staging only: owner calls drop client Access credentials and carry the
      // Mail service token to the issuer origin. Production forwards as-is.
      ...(isMailStagingArtifact()
        ? {
            fetcher: (input: RequestInfo | URL, init?: RequestInit) =>
              fetchOwner(
                new Request(input, init),
                (bridgeRequest().cloudflare?.env ?? {}) as MailRuntimeEnv
              ),
          }
        : {}),
    });
  },
  matches: proxyMatches,
});

const appSwitchWriteBudget = createAppSwitchWriteBudget();

export async function handleMailRequest(
  incoming: Request,
  env: MailRuntimeEnv,
  ctx: MailExecutionContext
) {
  // Install the RPC guard binding before the proxy reads any guard family.
  configureMailAbuseGuard(env);
  const finish = (response: Response) =>
    applyMailDocumentHeaders(
      incoming,
      applyMailResponsePolicy(incoming, response),
      env
    );
  const path = mailAppPath(incoming);
  if (path === null) return finish(new Response('Not Found', { status: 404 }));
  const denied = await denyWithoutStagingAccess(incoming, env);
  if (denied) return denied;
  if (
    resolveAppBase(new URL(incoming.url), mailMounts)?.mode === 'mounted' &&
    [
      '/api/auth/refresh-app-session',
      '/api/auth/verify-app-token',
      '/api/auth/logout',
    ].some((pattern) => matchRoute(pattern, path) !== null)
  )
    return finish(
      Response.json(
        { error: 'The shared session is managed by Web' },
        { status: 409 }
      )
    );
  const decision = decideOneOriginRequest(incoming, mailOneOriginConfig(env));
  if (decision.action !== 'serve') return finish(decision.response);
  const { request } = decision;
  if (path === '/_rum')
    return handleAppSwitchBeacon(
      request,
      (env as { APP_SWITCH_RUM?: AnalyticsEngineWriter }).APP_SWITCH_RUM,
      {
        ingest: (env as { APP_SWITCH_RUM_INGEST?: unknown })
          .APP_SWITCH_RUM_INGEST,
        budget: appSwitchWriteBudget,
        // No durable admission is bound yet, so ingest cannot write. The
        // admission and the dataset binding ship together, after review.
        admission: undefined,
        country: readCountry(request),
      }
    );
  // The public identity answers only on this artifact's own hosts; any other
  // host falls through to the guarded handler, which refuses it.
  if (path === '/api/build-info' && isOwnMailHost(request)) {
    const url = new URL(request.url);
    url.pathname = path;
    const identity = workerBuildInfo(retarget(request, url), 'mail');
    if (identity) return finish(identity);
  }
  const prepared = await prepareMailFunctionRequest(request);
  if (prepared instanceof Response) return finish(prepared);
  const response = finish(await dispatch(prepared, env, ctx));
  return decision.noindex ? applyOneOriginNoindex(response) : response;
}
