import { withoutCredentials } from '@tuturuuu/start-bridge/mount-isolation';

/**
 * External is sessionless on the shared apex. A request reaching it through
 * `tuturuuu.com/external` carries the visitor's apex cookies (the Web session,
 * PKCE verifiers, every other app's cookies) and possibly an `Authorization`
 * header; none of them may reach External code. Pages that read a session
 * stay on `external.tuturuuu.com` and answer 404 under the mount.
 */
const ROOT_ONLY_PAGES = new Set(['supabase']);

/** `supabase`, plus suffixed or encoded-slash forms such as `supabase.rsc`. */
const isRootOnlyPage = (segment: string) =>
  [...ROOT_ONLY_PAGES].some(
    (page) =>
      segment === page ||
      (segment.startsWith(page) && /^[./;]/u.test(segment.slice(page.length)))
  );

const notFound = () =>
  new Response('Not Found', {
    status: 404,
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });

/** First path segment under the mount, decoded and lower-cased. */
function mountedSegment(pathname: string, basePath: string) {
  if (pathname !== basePath && !pathname.startsWith(`${basePath}/`)) return '';
  const segment = pathname.slice(basePath.length).split('/').find(Boolean);
  if (segment === undefined) return '';
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The request External code may handle, or the response that ends it. Root
 * (subdomain) requests pass through unchanged.
 */
export function mountedBoundary(
  request: Request,
  mounts: { mountHosts: readonly string[]; basePath: string }
): Request | Response {
  const url = new URL(request.url);
  if (!mounts.mountHosts.includes(url.hostname.toLowerCase())) return request;
  const segment = mountedSegment(url.pathname, mounts.basePath);
  if (segment === null || isRootOnlyPage(segment)) return notFound();
  return withoutCredentials(request);
}
