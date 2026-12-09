import { matchRoute } from '@tuturuuu/start-bridge/route-match';

/**
 * `/api` paths served by this app itself. Every other `/api` path is
 * forwarded to Web, which re-derives the session and assurance. A local path
 * keeps the local assurance check, which fails closed because this Worker has
 * no admin credential. Keep in step with `api-registry.bridge.gen.ts`.
 */
export const TOOLS_LOCAL_API_PATHS = ['/api/build-info'] as const;

/**
 * Classifies with the matcher the endpoint dispatcher uses, so a path the
 * dispatcher serves locally is never treated as forwarded. Malformed input
 * counts as local, which fails closed.
 */
export function isToolsLocalApiPath(pathname: string) {
  try {
    return TOOLS_LOCAL_API_PATHS.some(
      (pattern) => matchRoute(pattern, pathname) !== null
    );
  } catch {
    return true;
  }
}
