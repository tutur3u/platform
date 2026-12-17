import type { RoadmapEnv, StoredRoadmapObservation } from './activity-object';
import { ROADMAP_ACTIVITY_INSTANCE } from './activity-instance';
import { deferHydration } from '@tuturuuu/roadmap-core/defer-hydration.ts';
import handler from '@tanstack/react-start/server-entry';
import {
  buildInfoResponse,
  isBuildInfoPath,
} from '@tuturuuu/roadmap-core/build-info.ts';
import {
  isCrossSiteServerCall,
  isHashedAssetPath,
  withRoadmapCachePolicy,
} from '@tuturuuu/roadmap-core/cache-policy.ts';
import { withContentSecurityPolicy } from '@tuturuuu/roadmap-core/csp.ts';
import {
  hostsResponse,
  isHostsPath,
} from '@tuturuuu/roadmap-core/live/host-probe.ts';
import {
  isStackCanaryPath,
  isStackPath,
  stackCanaryResponse,
} from '@tuturuuu/roadmap-core/live/stack-probe.ts';
import { roadmapNotFoundResponse } from '@tuturuuu/roadmap-core/not-found-response.tsx';
import { SITEMAP_PATH, sitemapResponse } from '@tuturuuu/roadmap-core/seo.ts';
import {
  isRoadmapRouteOverflow,
  normalizeLocalHost,
  prepareRoadmapRequest,
  roadmapBoundary,
  selectedBasepath,
} from '@tuturuuu/roadmap-core/request-boundary.ts';
import { BUILD_STACK_LIVE } from '@tuturuuu/roadmap-core/build-tech-stack.ts';
import {
  parseStackObservation,
  selectStackObservation,
  type StackObservation,
} from '@tuturuuu/roadmap-core/tech-stack.ts';

function assetFetch(
  env: unknown
): ((request: Request) => Promise<Response>) | undefined {
  if (!env || typeof env !== 'object' || !('ASSETS' in env)) return undefined;
  const assets = (env as { ASSETS?: { fetch?: unknown } }).ASSETS;
  if (!assets || typeof assets.fetch !== 'function') return undefined;
  return assets.fetch.bind(assets);
}

async function hashedAssetResponse(
  request: Request,
  env: unknown
): Promise<Response | undefined> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return undefined;
  const url = new URL(request.url);
  if (!isHashedAssetPath(url.pathname)) return undefined;
  const fetchAsset = assetFetch(env);
  if (!fetchAsset) return undefined;
  const upstream = await fetchAsset(
    new Request(url, { method: request.method })
  );
  if (!upstream.ok) return undefined;
  return withRoadmapCachePolicy(request, upstream);
}

const STACK_READ_MEMO_MS = 60_000;
let stackReadMemo: {
  at: number;
  value: Promise<StackObservation | null>;
} | null = null;

export function resetStackReadMemo() {
  stackReadMemo = null;
}

async function readRuntimeStack(
  env: RoadmapEnv | undefined,
  now: number
): Promise<StackObservation | null> {
  if (env?.ROADMAP_REFRESH_ENABLED !== 'true' || !env.ROADMAP_ACTIVITY) {
    return null;
  }
  if (!stackReadMemo || now - stackReadMemo.at > STACK_READ_MEMO_MS) {
    const stub = env.ROADMAP_ACTIVITY.getByName(ROADMAP_ACTIVITY_INSTANCE);
    const value = (
      typeof stub.readStack === 'function'
        ? stub.readStack()
        : stub.readSnapshot()
    )
      .then((payload) => {
        if (!payload) return null;
        const parsed = JSON.parse(payload) as
          | StackObservation
          | StoredRoadmapObservation;
        const raw =
          parsed && typeof parsed === 'object' && 'stack' in parsed
            ? parsed.stack
            : parsed;
        const validated = parseStackObservation(raw);
        return validated.mode === 'probed' ? validated : null;
      })
      .catch(() => {
        stackReadMemo = null;
        return null;
      });
    stackReadMemo = { at: now, value };
  }
  return stackReadMemo.value;
}

async function stackObservationResponse(
  request: Request,
  env: unknown
): Promise<Response> {
  const headers = {
    'cache-control': 'no-store, max-age=0',
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { ...headers, allow: 'GET, HEAD' },
    });
  }
  const now = Date.now();
  const runtimeStack = await readRuntimeStack(
    env as RoadmapEnv | undefined,
    now
  );
  const state = selectStackObservation(BUILD_STACK_LIVE, runtimeStack, now);
  const body = JSON.stringify({
    state: state.kind,
    checkedAt: state.observation?.checkedAt ?? null,
    source: state.observation?.source ?? null,
    main: state.observation?.main ?? null,
    apps: state.observation?.apps ?? [],
  });
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers,
  });
}

export { RoadmapActivity } from './activity-object';

export default {
  async scheduled(controller: ScheduledController, env: RoadmapEnv) {
    if (env.ROADMAP_REFRESH_ENABLED === 'true')
      await env.ROADMAP_ACTIVITY?.getByName(ROADMAP_ACTIVITY_INSTANCE).refresh(
        controller.scheduledTime
      );
  },
  ...handler,
  async fetch(...args: Parameters<typeof handler.fetch>) {
    const [incoming, ...options] = args;
    if (isRoadmapRouteOverflow(incoming)) {
      // With global_fetch_strictly_public, fetching the incoming same-zone URL
      // would match tuturuuu.com/roadmap* again and loop. Return 404 directly.
      return withRoadmapCachePolicy(
        incoming,
        new Response('Not Found', {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        })
      );
    }
    const request = normalizeLocalHost(incoming);
    const basepath = selectedBasepath(request);
    const boundary = roadmapBoundary(request, basepath);
    if (boundary) {
      // Redirects and 400s pass through; a 404 becomes the branded page.
      return withRoadmapCachePolicy(
        request,
        boundary.status === 404
          ? await withContentSecurityPolicy(roadmapNotFoundResponse(request))
          : boundary
      );
    }
    const url = new URL(request.url);
    if (
      isBuildInfoPath(url.pathname) &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      return withRoadmapCachePolicy(
        request,
        buildInfoResponse(
          __ROADMAP_BUILD_SHA__,
          request.method,
          __ROADMAP_BUILD_TIME__
        )
      );
    }
    if (url.pathname === SITEMAP_PATH) {
      return withRoadmapCachePolicy(
        request,
        sitemapResponse(request.method, __ROADMAP_BUILD_TIME__)
      );
    }
    if (isStackCanaryPath(url.pathname)) {
      const roadmapEnv = options[0] as RoadmapEnv | undefined;
      if (roadmapEnv?.ROADMAP_REFRESH_ENABLED !== 'true') {
        return withRoadmapCachePolicy(
          request,
          new Response(JSON.stringify({ error: 'Refresh disabled' }), {
            status: 503,
            headers: {
              'cache-control': 'no-store, max-age=0',
              'content-type': 'application/json; charset=utf-8',
              'x-content-type-options': 'nosniff',
            },
          })
        );
      }
      return withRoadmapCachePolicy(
        request,
        await stackCanaryResponse(request.method, (target, init) =>
          fetch(target, init)
        )
      );
    }
    if (isStackPath(url.pathname)) {
      return withRoadmapCachePolicy(
        request,
        await stackObservationResponse(request, options[0])
      );
    }
    if (isHostsPath(url.pathname)) {
      return withRoadmapCachePolicy(
        request,
        await hostsResponse(
          request.method,
          (url, init) => fetch(url, init),
          /^[a-f0-9]{40}$/.test(__ROADMAP_BUILD_SHA__)
            ? __ROADMAP_BUILD_SHA__
            : null
        )
      );
    }
    const asset = await hashedAssetResponse(request, options[0]);
    if (asset) return asset;
    if (isCrossSiteServerCall(request))
      return withRoadmapCachePolicy(
        request,
        new Response('Forbidden', { status: 403 })
      );
    const response = await handler.fetch(
      prepareRoadmapRequest(request, basepath),
      ...options
    );
    return withRoadmapCachePolicy(
      request,
      await withContentSecurityPolicy(response, deferHydration)
    );
  },
};
