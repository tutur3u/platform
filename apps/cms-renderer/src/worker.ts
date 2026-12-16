import type { RateLimit } from '@cloudflare/workers-types';
import type { parseCmsPageVersion } from '@tuturuuu/cms-blocks/schema';
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { z } from 'zod';
import bridgeConfig from '../start-bridge.config';
import {
  CMS_RENDERER_OPS_HOST,
  type CmsRendererBuildInfo,
  defaultBuildInfo,
  handleOperationalHost,
  isReservedNonTenantHost,
} from './build-info';
import { cacheRequest } from './cache-key';
import { isCacheableHtml, isCacheableRequest } from './html-cache';
import { loadPublishedPage } from './live-delivery';
import { purgePage } from './purge';
import { workspaceCacheEpoch } from './workspace-cache';

export { cacheRequest } from './cache-key';

const tokensSchema = z.object({
  foreground: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default('#171717'),
  background: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default('#ffffff'),
  font: z.enum(['sans-serif', 'serif', 'monospace']).default('sans-serif'),
});
const siteSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().uuid(),
  defaultLocale: z.string().min(2).max(10),
  edgeCache: z.boolean().optional(),
  tokens: tokensSchema.default({
    foreground: '#171717',
    background: '#ffffff',
    font: 'sans-serif',
  }),
});
const sitesSchema = z.record(z.string(), siteSchema);
export type PublishedPage = {
  page: NonNullable<ReturnType<typeof parseCmsPageVersion>>;
  locale: string;
  title: string;
  description?: string;
  ogImage?: string;
  tokens: z.infer<typeof tokensSchema>;
};
export type Environment = {
  CMS_SITES?: string;
  CMS_DELIVERY_ORIGIN?: string;
  CMS_HTML_CACHE_GENERATION?: string;
  CMS_PURGE_TOKENS?: string;
  CMS_PURGE_RATE_LIMITER?: RateLimit;
  ASSETS?: { fetch: typeof fetch };
};
type Dependencies = {
  fetch: typeof fetch;
  cache: Pick<Cache, 'match' | 'put' | 'delete'>;
  render: (request: Request, page: PublishedPage) => Promise<Response>;
  buildInfo?: CmsRendererBuildInfo;
};

export async function serve(
  request: Request,
  env: Environment,
  deps: Dependencies
): Promise<Response> {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  // Operational host serves /api/build-info only and never touches tenant state.
  if (host === CMS_RENDERER_OPS_HOST) {
    return handleOperationalHost(
      request,
      url,
      deps.buildInfo ?? defaultBuildInfo()
    );
  }
  const fail = (status: number) =>
    new Response(status === 404 ? 'Page not found' : 'Site unavailable', {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
  if (isReservedNonTenantHost(host)) return fail(404);
  let sites: z.infer<typeof sitesSchema>;
  try {
    sites = sitesSchema.parse(JSON.parse(env.CMS_SITES ?? '{}'));
  } catch {
    return fail(503);
  }
  if (Object.keys(sites).some((siteHost) => isReservedNonTenantHost(siteHost)))
    return fail(503);
  if (
    !resolveAppBase(url, {
      ...bridgeConfig.mounts,
      app: 'cms-renderer',
      rootHosts: Object.keys(sites),
    })
  )
    return fail(404);
  const site = sites[host];
  if (!Object.hasOwn(sites, host) || !site) return fail(404);
  if (url.pathname.startsWith('/__cms/cache')) return fail(404);
  if (url.pathname === '/__cms/purge')
    return purgePage({
      request,
      siteId: site.id,
      workspaceId: site.workspaceId,
      origin: url.origin,
      tokensJson: env.CMS_PURGE_TOKENS,
      limiter: env.CMS_PURGE_RATE_LIMITER,
      cache: deps.cache,
    });
  if (!['GET', 'HEAD'].includes(request.method)) return fail(405);
  // Static assets are served by the Worker asset binding after an admitted host.
  if (url.pathname.startsWith('/assets/'))
    return env.ASSETS ? env.ASSETS.fetch(request) : fail(404);
  try {
    const path = url.pathname.replace(/\/$/, '') || '/';
    const delivered = await loadPublishedPage({
      origin: env.CMS_DELIVERY_ORIGIN ?? '',
      workspaceId: site.workspaceId,
      path,
      fetch: deps.fetch,
    });
    if (delivered.kind === 'unbound') return fail(409);
    if (delivered.kind === 'missing') return fail(404);
    if (delivered.kind !== 'page') return fail(503);
    const { page, versionId, title, description, ogImage, deliveryVersion } =
      delivered;
    const locale = /^\/en(?:\/|$)/.test(path) ? 'en' : site.defaultLocale;
    const generation = z.uuid().safeParse(env.CMS_HTML_CACHE_GENERATION);
    const eligible =
      site.edgeCache && generation.success && isCacheableRequest(request, url);
    let key: Request | undefined;
    let hit: Response | undefined;
    if (eligible) {
      try {
        const scope = {
          origin: url.origin,
          site: site.id,
          workspaceId: site.workspaceId,
        };
        const epoch = await workspaceCacheEpoch(scope, deps.cache);
        key = cacheRequest({
          ...scope,
          path,
          locale,
          version: versionId,
          epoch,
          deliveryVersion,
          namespace: JSON.stringify([
            'public-html-v1',
            generation.data,
            env.CMS_DELIVERY_ORIGIN,
            site.tokens,
          ]),
        });
        hit = await deps.cache.match(key);
      } catch {
        key = undefined;
        console.warn('CMS HTML cache lookup failed');
      }
    }
    if (hit) return publicPageResponse(hit, request.method, locale, 'hit');
    const renderRequest =
      eligible && request.method === 'GET'
        ? new Request(url, { headers: { accept: 'text/html' } })
        : request;
    const result = await deps.render(renderRequest, {
      page,
      locale,
      tokens: site.tokens,
      title,
      description,
      ogImage,
    });
    const response = publicPageResponse(
      result,
      request.method,
      locale,
      key ? 'miss' : 'bypass'
    );
    if (key && request.method === 'GET' && isCacheableHtml(result)) {
      const cached = response.clone();
      cached.headers.set('Cache-Control', 'public, max-age=30, s-maxage=30');
      try {
        await deps.cache.put(key, cached);
      } catch {
        console.warn('CMS HTML cache write failed');
      }
    }
    return response;
  } catch {
    return fail(503);
  }
}

function publicPageResponse(
  result: Response,
  method: string,
  locale: string,
  cacheStatus: 'hit' | 'miss' | 'bypass'
) {
  const response = new Response(method === 'HEAD' ? null : result.body, result);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.delete('CDN-Cache-Control');
  response.headers.delete('Cloudflare-CDN-Cache-Control');
  response.headers.delete('Surrogate-Control');
  response.headers.set('Content-Language', locale);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-CMS-HTML-Cache', cacheStatus);
  return response;
}
