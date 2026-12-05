import { framablePathRegexes } from '@tuturuuu/utils/framable-paths';
import { APP_SEO_POLICY } from '@tuturuuu/utils/seo';
import {
  robotsForUrl,
  seoPolicyForLegacyOrigin,
} from '@tuturuuu/utils/seo-robots';
import { publicAssets } from './public-assets.bridge.gen';

const policy = APP_SEO_POLICY.nova;
const publicLegacyOrigins = ['https://nova.ai.vn', 'https://nova.tuturuuu.com'];
const framablePaths = framablePathRegexes();

export function applyResponsePolicy(
  request: Request,
  response: Response,
  noindex = false
) {
  const url = new URL(request.url);
  const result = new Response(response.body, response);
  result.headers.set(
    'X-Robots-Tag',
    robotsForUrl(
      seoPolicyForLegacyOrigin(policy, url, publicLegacyOrigins),
      url,
      {
        noindex,
      }
    ) ?? 'index, follow'
  );
  if (framablePaths.some((pattern) => pattern.test(url.pathname))) {
    result.headers.delete('X-Frame-Options');
  } else {
    const policies = (result.headers.get('Content-Security-Policy') ?? '')
      .split(',')
      .map((policy) => {
        const directives = policy
          .split(';')
          .map((value) => value.trim())
          .filter(
            (value) => value && !/^frame-ancestors(?:\s|$)/iu.test(value)
          );
        directives.push("frame-ancestors 'none'");
        return directives.join('; ');
      });
    result.headers.set('Content-Security-Policy', policies.join(', '));
    result.headers.set('X-Frame-Options', 'DENY');
  }
  result.headers.set('X-Content-Type-Options', 'nosniff');
  result.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const assetPath =
    url.host === 'tuturuuu.com' && url.pathname.startsWith('/nova/')
      ? url.pathname.slice('/nova'.length)
      : url.pathname;
  const isAsset =
    (request.method === 'GET' || request.method === 'HEAD') &&
    (assetPath.startsWith('/assets/') || publicAssets.has(assetPath));
  if (!isAsset) {
    result.headers.set('Cache-Control', 'private, no-store');
    const vary =
      result.headers
        .get('Vary')
        ?.split(',')
        .map((value) => value.trim().toLowerCase()) ?? [];
    if (!vary.includes('cookie')) result.headers.append('Vary', 'Cookie');
  }
  return result;
}
