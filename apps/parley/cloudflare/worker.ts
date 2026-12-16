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
import { centralFirst } from '../src/start-bridge/central-first';
import { publicAssets } from '../src/start-bridge/public-assets.bridge.gen';
import appConfig from '../start-bridge.config';
import {
  handleParleyLiveConnect,
  type ParleyLiveConnectEnv,
} from './live-connect';

export interface ParleyEnvironment extends ParleyLiveConnectEnv {
  ASSETS: AssetsBinding;
  MEETING_AI_PROVIDER?: AssetsBinding;
  INTERNAL_WEB_API_ORIGIN?: string;
  TUTURUUU_NOINDEX?: string;
  NEXT_PUBLIC_MEETING_APP?: string;
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_WEB_APP_URL?: string;
  MEET_REALTIME_URL?: string;
  MEET_CLASS_ATTENDANCE_ENABLED?: string;
  MEET_CLASS_TIMER_ENABLED?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
}

interface WorkerContext {
  waitUntil(work: Promise<unknown>): void;
}

type ApiEntry = typeof import('../src/start-bridge/api-entry');

// Robots policy: this app's entry in packages/utils/src/seo-policy.json.
const seoPolicy = {
  origin: 'https://parley.tuturuuu.com',
  localePrefix: 'never' as const,
  publicPaths: [] as string[],
  publicPatterns: [] as string[],
};

const mounts = {
  app: 'parley',
  rootHosts: ['parley.tutur3u.com'] as string[],
  mountHosts: [] as string[],
  unknownHost: 'reject' as const,
  ...appConfig.mounts,
};

// Route handlers and proxy are server code (`server-only` is valid only in the
// rsc environment), while this entry is bundled in ssr: load them from rsc.
const handler = (
  import.meta.viteRsc.loadModule('rsc', 'bridge-api') as Promise<ApiEntry>
).then(({ endpoints, proxy, proxyConfig }) =>
  createBridgeHandler<ParleyEnvironment, WorkerContext>({
    mounts,
    csp: appConfig.csp,
    apiOrigin: appConfig.apiOrigin,
    webApiOrigin: appConfig.webApiOrigin,
    framablePaths: appConfig.framablePaths,
    start: createBridgeStartHandler(),
    serverFnBase: '/_serverFn',
    proxy,
    matches: createProxyMatcher(proxyConfig.matcher, defaultProxyMatches),
    endpoints,
    centralFirst,
    functionBase: '/_serverFn',
    functionProxy: createFunctionProxy({ targetApp: 'parley' }),
    publicAssets,
    assets: (env) => env.ASSETS,
    centralApiOrigin: (env) =>
      env.INTERNAL_WEB_API_ORIGIN ??
      env.NEXT_PUBLIC_WEB_APP_URL ??
      'https://tuturuuu.com',
  })
);

export default {
  fetch: withHstsResponsePolicy(
    async (request: Request, env: ParleyEnvironment, ctx: WorkerContext) => {
      let response: Response;
      try {
        const live = handleParleyLiveConnect(request, env, mounts);
        response = live ? await live : await (await handler)(request, env, ctx);
      } catch (error) {
        console.error('[start-bridge] parley worker failed', error);
        response = bridgeErrorResponse();
      }
      if (response.status === 101) return response;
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
