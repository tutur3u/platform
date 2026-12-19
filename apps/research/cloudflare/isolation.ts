import {
  hasAmbiguousSupabaseSession,
  isolateMountedRequest,
  type MountIsolationConfig,
  scopeMountedResponseCookies,
  stripMountedSupabaseWrites,
} from '@tuturuuu/start-bridge/mount-isolation';
import { admitMountedMutation } from '@tuturuuu/start-bridge/start/csrf-admission';
import { stripMountedSessionWrites } from '@tuturuuu/start-bridge/start/mounted-session-guard';
import { LAST_WORKSPACE_COOKIE } from '../src/lib/landing';
import { RESEARCH_BASE } from './routing';

/**
 * Research is served only on the shared apex (tuturuuu.com/research), where
 * every request carries the host-only cookies Web set with `Path=/`. Its
 * Worker does not go through createBridgeHandler, so it applies the same
 * mount isolation itself: app code sees its own two cookies, the logout
 * fence, the list of ended sessions and an access-token-only Supabase
 * session (no refresh or provider token), and it can write only its own
 * cookies, host-only at `Path=/research`.
 */
export const RESEARCH_ISOLATION: MountIsolationConfig = {
  ownedCookies: ['NEXT_LOCALE', LAST_WORKSPACE_COOKIE],
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The refusal for a mutation on the mount, or null. Duplicate session
 * cookies could resolve to different users in the bridge and in app code,
 * and a cookie-bearing mutation must come from this origin.
 */
export function refuseResearchMutation(
  request: Request,
  appPath: string
): Response | null {
  if (
    !SAFE_METHODS.has(request.method) &&
    hasAmbiguousSupabaseSession(request.headers.get('cookie'))
  )
    return new Response('Ambiguous session', {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  return admitMountedMutation({ appPath, mode: 'enforce', request });
}

/** The request app code sees: only the cookies the mount admits. */
export function isolateResearchRequest(request: Request): Request {
  return isolateMountedRequest(request, RESEARCH_ISOLATION);
}

/**
 * The answer with every session and foreign `Set-Cookie` dropped and the
 * owned ones scoped to the mount.
 */
export function scopeResearchResponse(response: Response): Response {
  return scopeMountedResponseCookies(
    stripMountedSupabaseWrites(stripMountedSessionWrites(response)),
    RESEARCH_BASE,
    RESEARCH_ISOLATION
  );
}
