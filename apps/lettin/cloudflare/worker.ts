/// <reference types="@vitejs/plugin-rsc/types" />
import type { AssetsBinding } from '@tuturuuu/start-bridge/assets';
import { createFunctionProxy } from '@tuturuuu/start-bridge/function-proxy';
import { defaultProxyMatches } from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import { withHstsResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import {
  bridgeErrorResponse,
  createBridgeHandler,
} from '@tuturuuu/start-bridge/start/handler';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import { withSettledResponse } from '@tuturuuu/utils/worker-settled-fetch';
import seoPolicies from '../../../packages/utils/src/seo-policy.json';
import { config as proxyConfig, proxy } from '../src/proxy';
import {
  isUnroutableLettinPath,
  lettinHeadersTimeoutMs,
} from '../src/request-gate';
import { centralFirst } from '../src/start-bridge/central-first';
import { publicAssets } from '../src/start-bridge/public-assets.bridge.gen';
import appConfig, { resolveWebApiOrigin } from '../start-bridge.config';

export interface LettinEnvironment {
  ASSETS: AssetsBinding;
  LETTIN_DB: D1Database;
  LETTIN_MEDIA: R2Bucket;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  INTERNAL_WEB_API_ORIGIN?: string;
  TUTURUUU_WEB_API_HOSTS?: string;
  TUTURUUU_NOINDEX?: string;
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_WEB_APP_URL?: string;
}

interface WorkerContext {
  waitUntil(work: Promise<unknown>): void;
}

type ApiEntry = typeof import('../src/start-bridge/api-entry');

// Robots policy: this app's entry in packages/utils/src/seo-policy.json.
const seoPolicy = seoPolicies.lettin;

// One artifact: the subdomain root and the tuturuuu.com/lettin mount.
const mounts = {
  app: 'lettin',
  rootHosts: ['lettin.tuturuuu.com'],
  mountHosts: ['tuturuuu.com'],
  basePath: '/lettin',
  unknownHost: 'reject' as const,
  ...appConfig.mounts,
};

// Route handlers are server code (`server-only` is valid only in the rsc
// environment), while this entry is bundled in ssr: load them from rsc.
const handler = (
  import.meta.viteRsc.loadModule('rsc', 'bridge-api') as Promise<ApiEntry>
).then(({ endpoints }) =>
  createBridgeHandler<LettinEnvironment, WorkerContext>({
    mounts,
    csp: appConfig.csp,
    apiOrigin: appConfig.apiOrigin,
    webApiOrigin: appConfig.webApiOrigin,
    framablePaths: appConfig.framablePaths,
    start: createBridgeStartHandler(),
    serverFnBase: '/_serverFn',
    proxy,
    // The proxy's own `config.matcher`, evaluated like Next.
    matches: createProxyMatcher(proxyConfig.matcher, defaultProxyMatches),
    endpoints,
    centralFirst,
    functionBase: '/_serverFn',
    functionProxy: createFunctionProxy({ targetApp: 'lettin' }),
    publicAssets,
    assets: (env) => env.ASSETS,
    centralApiOrigin: (env) => resolveWebApiOrigin(env),
  })
);

const settledFetch = withSettledResponse<LettinEnvironment, WorkerContext>(
  async (request: Request, env: LettinEnvironment, ctx: WorkerContext) => {
    // Refuse every request before any app code runs when the Web API origin
    // binding is set to anything but an allowlisted https origin: server
    // code reads the same variable for credentialed internal API calls.
    resolveWebApiOrigin(env);
    return (await handler)(request, env, ctx);
  },
  {
    app: 'lettin',
    isUnroutable: isUnroutableLettinPath,
    headersTimeoutMs: lettinHeadersTimeoutMs,
  }
);

export default {
  fetch: withHstsResponsePolicy(
    async (request: Request, env: LettinEnvironment, ctx: WorkerContext) => {
      let response: Response;
      try {
        response = await settledFetch(request, env, ctx);
      } catch (error) {
        // Even a failed route load answers through the response policy.
        console.error('[start-bridge] worker failed', error);
        response = bridgeErrorResponse();
      }
      return appConfig.wrapResponse
        ? appConfig.wrapResponse(response, {
            request,
            env,
            mounts,
            publicAssets,
            framablePaths: appConfig.framablePaths,
            seoPolicy,
          })
        : response;
    }
  ),
};
