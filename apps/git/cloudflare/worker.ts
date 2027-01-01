/// <reference types="@vitejs/plugin-rsc/types" />
import type { AssetsBinding } from '@tuturuuu/start-bridge/assets';
import { isLocalDevServer } from '@tuturuuu/start-bridge/dev-server';
import { createFunctionProxy } from '@tuturuuu/start-bridge/function-proxy';
import { withLegacySeoAsset } from '@tuturuuu/start-bridge/response-policy';
import { defaultProxyMatches } from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import {
  bridgeErrorResponse,
  createBridgeHandler,
} from '@tuturuuu/start-bridge/start/handler';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import {
  applyLegacyCanonicalRedirect,
  permanentOneOriginMode,
  type OneOriginMode,
} from '@tuturuuu/utils/one-origin-routing';
import { CENTRAL_WEB_ORIGIN } from '../src/constants/central-web-origin.mjs';
import { defaultLocale, supportedLocales } from '../src/i18n/routing';
import {
  type EdgePageCacheStore,
  serveWithEdgePageCache,
} from '../src/lib/edge-page-cache';
import { config as proxyConfig, proxy } from '../src/proxy';
import appConfig from '../start-bridge.config';
import { centralFirst } from '../src/start-bridge/central-first';
import { publicAssets } from '../src/start-bridge/public-assets.bridge.gen';
import { configureGitAbuseGuard } from '../src/runtime/abuse-guard';

export interface GitEnvironment {
  ASSETS: AssetsBinding;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  ENCRYPTION_MASTER_KEY?: string;
  TUTURUUU_APP_COORDINATION_SECRET?: string;
  TUTURUUU_NOINDEX?: string;
  TTR_ONE_ORIGIN_GIT?: string;
  TTR_ONE_ORIGIN_GIT_REDIRECT_STATUS?: string;
}

interface WorkerContext {
  waitUntil(work: Promise<unknown>): void;
}

type WorkerCaches = { default?: EdgePageCacheStore };

type ApiEntry = typeof import('../src/start-bridge/api-entry');

const legacySeoPolicy = {
  origin: 'https://git.tuturuuu.com',
  localePrefix: 'never',
  publicPaths: ['tutur3u/platform'],
  publicPatterns: ['', '[^/]+/[^/]+(?:/.*)?'],
};

const mountedSeoPolicy = {
  ...legacySeoPolicy,
  origin: 'https://tuturuuu.com',
  basePath: '/git',
};

const mounts = {
  app: 'git',
  rootHosts: ['git.tuturuuu.com'],
  mountHosts: ['tuturuuu.com'],
  basePath: '/git',
  ...appConfig.mounts,
};

const handler = () =>
  (
    import.meta.viteRsc.loadModule('rsc', 'bridge-api') as Promise<ApiEntry>
  ).then(({ endpoints }) =>
    createBridgeHandler<GitEnvironment, WorkerContext>({
      mounts,
      csp: appConfig.csp,
      apiOrigin: appConfig.apiOrigin,
      framablePaths: appConfig.framablePaths,
      start: createBridgeStartHandler(),
      serverFnBase: '/_serverFn',
      proxy,
      matches: createProxyMatcher(proxyConfig.matcher, defaultProxyMatches),
      endpoints,
      centralFirst,
      functionBase: '/_serverFn',
      functionProxy: createFunctionProxy({ targetApp: 'git' }),
      publicAssets,
      assets: (env) => env.ASSETS,
      centralApiOrigin: () => CENTRAL_WEB_ORIGIN,
      webApiOrigin: appConfig.webApiOrigin,
      refuseWebApiRedirects: appConfig.refuseWebApiRedirects,
    })
  );

function cutoverMode(env: GitEnvironment) {
  return permanentOneOriginMode({
    mode: env.TTR_ONE_ORIGIN_GIT,
    redirectStatus: env.TTR_ONE_ORIGIN_GIT_REDIRECT_STATUS,
    noindex: env.TUTURUUU_NOINDEX,
  });
}

/** Why this Worker must not serve; the dev server runs without these. */
function startupProblem(env: GitEnvironment) {
  if (isLocalDevServer()) return undefined;
  if (process.env.NODE_ENV !== 'production')
    return 'Production runtime required';
  const required = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
    'TUTURUUU_APP_COORDINATION_SECRET',
    'ENCRYPTION_MASTER_KEY',
  ] as const;
  if (!env.ASSETS || required.some((name) => !env[name]?.trim()))
    return 'Missing required Worker bindings';
  return undefined;
}

async function render(
  request: Request,
  env: GitEnvironment,
  ctx: WorkerContext,
  mode: OneOriginMode
) {
  let response: Response;
  try {
    const problem = startupProblem(env);
    if (problem) throw new Error(problem);
    configureGitAbuseGuard(env);
    response = await (
      await handler()
    )(
      request,
      {
        ...env,
        TTR_ONE_ORIGIN_GIT: mode,
        TTR_ONE_ORIGIN_GIT_REDIRECT_STATUS: '301',
      },
      ctx
    );
    if (
      response.status === 301 &&
      mode === 'on' &&
      new URL(request.url).origin === legacySeoPolicy.origin
    )
      response = applyLegacyCanonicalRedirect(
        response,
        mountedSeoPolicy.origin + mountedSeoPolicy.basePath
      );
  } catch (error) {
    console.error('[start-bridge] worker failed', error);
    response = bridgeErrorResponse();
  }
  response = await withLegacySeoAsset(response, request, {
    legacyOrigin: legacySeoPolicy.origin,
    apexBase: mountedSeoPolicy.origin + mountedSeoPolicy.basePath,
    passthrough: mode !== 'on',
  });
  return appConfig.wrapResponse
    ? appConfig.wrapResponse(response, {
        request,
        env,
        mounts,
        publicAssets,
        framablePaths: appConfig.framablePaths,
        seoPolicy:
          new URL(request.url).origin === mountedSeoPolicy.origin
            ? mountedSeoPolicy
            : legacySeoPolicy,
      })
    : response;
}

export default {
  async fetch(request: Request, env: GitEnvironment, ctx: WorkerContext) {
    const store = (globalThis as { caches?: WorkerCaches }).caches?.default;
    const { origin } = new URL(request.url);
    let mode: OneOriginMode;
    try {
      mode = cutoverMode(env);
    } catch (error) {
      console.error('[start-bridge] invalid Git cutover configuration', error);
      return bridgeErrorResponse();
    }
    const renderPage = () => render(request, env, ctx, mode);
    if (!store || (origin === legacySeoPolicy.origin && mode === 'on'))
      return renderPage();
    const mounted = origin === mountedSeoPolicy.origin;
    if (mounted && mode === 'off') return renderPage();

    return serveWithEdgePageCache({
      options: {
        defaultLocale,
        locales: supportedLocales,
        mountBase: mounted ? mountedSeoPolicy.basePath : undefined,
        cutoverState: `${mode}:${env.TUTURUUU_NOINDEX === '1' ? 'private' : 'public'}`,
        store,
        waitUntil: (work) => ctx.waitUntil(work),
      },
      render: renderPage,
      request,
    });
  },
};
