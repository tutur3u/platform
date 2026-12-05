import { withoutCredentials } from '@tuturuuu/start-bridge/mount-isolation';
import { isMountedPath } from '../src/mounted-surface';

/**
 * External is sessionless on the shared apex. A request reaching it through
 * `tuturuuu.com/external` carries the visitor's apex cookies (the Web session,
 * PKCE verifiers, every other app's cookies) and possibly an `Authorization`
 * header; none of them may reach External code. Only the listed surface
 * (`src/mounted-surface.ts`) is served there; everything else answers 404
 * before any External code runs.
 */
const notFound = () =>
  new Response('Not Found', {
    status: 404,
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });

/** The decoded app-relative path under the mount, or null when unusable. */
function mountedPath(pathname: string, basePath: string) {
  if (pathname !== basePath && !pathname.startsWith(`${basePath}/`))
    return null;
  try {
    return decodeURIComponent(pathname.slice(basePath.length)) || '/';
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
  mounts: { mountHosts: readonly string[]; basePath: string },
  publicAssets: ReadonlySet<string> = new Set()
): Request | Response {
  const url = new URL(request.url);
  if (!mounts.mountHosts.includes(url.hostname.toLowerCase())) return request;
  const path = mountedPath(url.pathname, mounts.basePath);
  if (path === null || !isMountedPath(path, publicAssets)) return notFound();
  return withoutCredentials(request);
}
