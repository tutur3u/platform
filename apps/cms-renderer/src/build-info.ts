export const CMS_RENDERER_OPS_HOST = 'cms-renderer.tuturuuu.com';
export const CMS_RENDERER_BUILD_INFO_PATH = '/api/build-info';

export type CmsRendererBuildInfo = {
  appName: 'cms-renderer';
  commitHash: string;
  shortCommitHash: string;
  builtAt: string;
  environment: string;
  refName: string;
};

declare const __CMS_RENDERER_BUILD_INFO__: CmsRendererBuildInfo | undefined;

const FALLBACK_BUILD_INFO: CmsRendererBuildInfo = {
  appName: 'cms-renderer',
  commitHash: 'local',
  shortCommitHash: 'local',
  builtAt: 'local',
  environment: 'local',
  refName: 'local',
};

export function defaultBuildInfo(): CmsRendererBuildInfo {
  return typeof __CMS_RENDERER_BUILD_INFO__ !== 'undefined'
    ? __CMS_RENDERER_BUILD_INFO__
    : FALLBACK_BUILD_INFO;
}

const RESERVED_PLATFORM_DOMAINS = ['tuturuuu.com', 'tutur3u.com'] as const;

/**
 * Operational and first-party platform hosts that may never be bound in
 * CMS_SITES as tenant domains. Trailing dots and case are normalized so a
 * variant spelling cannot bypass the check.
 */
export function isReservedNonTenantHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/u, '');
  if (!normalized) return true;
  if (normalized === CMS_RENDERER_OPS_HOST) return true;
  return RESERVED_PLATFORM_DOMAINS.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`)
  );
}

const OPS_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, nosnippet',
} as const;

/**
 * Strict handler for the non-tenant operational host (`cms-renderer.tuturuuu.com`).
 * Serves `/api/build-info` only and answers 404 on every other path, never
 * consulting CMS_SITES, delivery, purge, cache, or static assets.
 */
export function handleOperationalHost(
  request: Request,
  url: URL,
  buildInfo: CmsRendererBuildInfo
): Response {
  if (url.pathname !== CMS_RENDERER_BUILD_INFO_PATH) {
    return new Response('Page not found', {
      status: 404,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
        ...OPS_SECURITY_HEADERS,
      },
    });
  }
  const allowHeaders = {
    Allow: 'GET, HEAD, OPTIONS',
    'Cache-Control': 'no-store',
    ...OPS_SECURITY_HEADERS,
  };
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: allowHeaders });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: allowHeaders });
  }
  const body =
    request.method === 'HEAD' ? null : JSON.stringify(buildInfo, null, 2);
  return new Response(body, {
    status: 200,
    headers: {
      'Cache-Control': 'no-store, max-age=0',
      'Content-Type': 'application/json; charset=utf-8',
      ...OPS_SECURITY_HEADERS,
    },
  });
}
