import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';
import { mastermindMount, secure } from './request';

const BUILD_INFO_PATH = '/api/build-info';

/**
 * Public release identity for mastermind.tuturuuu.com/api/build-info, the one
 * path Cloudflare Access lets through anonymously. On the dedicated HTTPS
 * host only, it answers before the environment, session and owner checks,
 * reads no cookie, header or Worker binding, and returns only the app name,
 * commit and build time. Access path rules can also match subpaths and ignore
 * the query, so every /api/build-info/* path and any query string, even a
 * bare `?`, is a 404 here instead of reaching the owner-gated app.
 */
export function mastermindBuildInfo(request: Request): Response | null {
  const url = new URL(request.url);
  if (
    url.protocol !== 'https:' ||
    !mastermindMount.rootHosts.includes(url.hostname)
  ) {
    return null;
  }
  const { pathname } = url;
  if (
    pathname.startsWith(`${BUILD_INFO_PATH}/`) ||
    (pathname === BUILD_INFO_PATH && request.url.includes('?'))
  ) {
    return secure(new Response('Not found', { status: 404 }));
  }
  if (pathname !== BUILD_INFO_PATH) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const refused = secure(new Response(null, { status: 405 }));
    refused.headers.set('Allow', 'GET, HEAD');
    return refused;
  }
  const { appName, commitHash, builtAt } = getPlatformReleaseInfo('mastermind');
  const response = secure(
    new Response(JSON.stringify({ appName, commitHash, builtAt }, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow, nosnippet',
      },
    })
  );
  return request.method === 'HEAD'
    ? new Response(null, { status: 200, headers: response.headers })
    : response;
}
