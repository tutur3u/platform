import { type AssetsBinding, fetchAsset } from '@tuturuuu/start-bridge/assets';
import { createBasePath, retarget } from '@tuturuuu/start-bridge/base-path';
import {
  createNonce,
  defaultContentSecurityPolicy,
} from '@tuturuuu/start-bridge/csp';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import {
  createRootResponsePolicy,
  withHstsResponsePolicy,
} from '@tuturuuu/start-bridge/response-policy';
import {
  CSP_REPORT_PATH,
  collectDocumentSecurityReport,
  secureBridgeDocument,
} from '@tuturuuu/start-bridge/start/app-config';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import { workerBuildInfo } from '@tuturuuu/utils/worker-build-info';
import { createCspReportSink } from './csp-report';
import {
  isolateResearchRequest,
  refuseResearchMutation,
  scopeResearchResponse,
} from './isolation';
import {
  ownsResearchPath,
  RESEARCH_BASE,
  RESEARCH_ORIGIN,
  researchLoginDestination,
} from './routing';

export interface ResearchEnvironment {
  ASSETS: AssetsBinding;
  TUTURUUU_NOINDEX?: string;
  TTR_TRUSTED_TYPES_RESEARCH?: string;
}

const base = createBasePath({ app: 'research', basePath: RESEARCH_BASE });
const mounts = {
  app: 'research',
  rootHosts: [],
  mountHosts: ['tuturuuu.com'],
  basePath: RESEARCH_BASE,
  unknownHost: 'reject',
} as const;
const render = createBridgeStartHandler();
const cspReport = createCspReportSink(collectDocumentSecurityReport);
// Research is staff and partner only: never indexed.
const policy = createRootResponsePolicy<ResearchEnvironment>({
  seo: () => 'noindex, nofollow',
});
const hashedAsset =
  /^\/assets\/.+-[\w-]{8}\.(?:css|js|mjs|woff2?|wasm|png|svg|webp)$/u;

/**
 * The shared-origin boundary around everything below: a mutation is admitted
 * on the original cookies, then no code in this Worker sees a refresh token or
 * another app's cookie, and no answer writes a cookie Research does not own.
 */
async function handleRequest(
  incoming: Request,
  env: ResearchEnvironment
): Promise<Response> {
  const url = new URL(incoming.url);
  if (url.origin !== RESEARCH_ORIGIN || !ownsResearchPath(url.pathname)) {
    return new Response('Not Found', { status: 404 });
  }
  const refused = refuseResearchMutation(
    incoming,
    url.pathname.slice(RESEARCH_BASE.length) || '/'
  );
  if (refused) return refused;
  return scopeResearchResponse(
    await serveResearch(isolateResearchRequest(incoming), env)
  );
}

async function serveResearch(
  request: Request,
  env: ResearchEnvironment
): Promise<Response> {
  const url = new URL(request.url);
  const stripped = base.stripRequest(request);
  if (!stripped) return new Response('Not Found', { status: 404 });
  const routed: Request = stripped;

  const build = workerBuildInfo(routed, 'research');
  const path = new URL(routed.url).pathname;
  // The routed request owns the body stream once the mount is stripped.
  if (path === CSP_REPORT_PATH) return cspReport(routed);
  const nonce = createNonce();
  const response = policy(build ?? (await renderApp()), {
    request,
    env,
    mounts,
    seoPolicy: undefined,
  });
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    response.status === 200 &&
    hashedAsset.test(path) &&
    response.headers.get('Cache-Control')?.startsWith('public,') &&
    !response.headers.has('Set-Cookie')
  ) {
    response.headers.set(
      'Cache-Control',
      'public, max-age=31536000, immutable'
    );
  }
  if (response.headers.get('Content-Type')?.includes('text/html'))
    response.headers.set(
      'Content-Security-Policy',
      defaultContentSecurityPolicy(nonce)
    );
  const secured = secureBridgeDocument(response, {
    request,
    env,
    app: 'research',
    basePath: RESEARCH_BASE,
  });
  return request.method === 'HEAD' ? new Response(null, secured) : secured;

  function renderApp() {
    if (path === '/login') {
      return new Response(null, {
        status: 307,
        headers: {
          Location: researchLoginDestination(url.searchParams.get('next')).href,
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    if (path.startsWith('/assets/')) return fetchAsset(env.ASSETS, routed);
    // Start canonicalizes the mounted index to a slash; render that path
    // internally so the public entry stays at the bare mount.
    if (url.pathname === RESEARCH_BASE) url.pathname = `${RESEARCH_BASE}/`;
    return withBridgeRequest({ request, appBase: RESEARCH_BASE, nonce }, () =>
      render.fetch(url.href === request.url ? request : retarget(request, url))
    );
  }
}

export default { fetch: withHstsResponsePolicy(handleRequest) };
