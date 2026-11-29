import 'server-only';

import type { SupabaseClient, User } from '@supabase/supabase-js';
import {
  type AppSessionTargetApp,
  attachSupabaseAuthUser,
  createAppSessionUser,
  getAppSessionClaimsFromRequest,
  hasAppLogoutFence,
  hasSupportedSupabaseAuthCookie,
} from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
  getBearerAccessToken,
} from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types/db';
import {
  checkUserSuspension,
  isUserCurrentlySuspended,
} from '@tuturuuu/utils/abuse-protection/user-suspension';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { verifyConfiguredAppSessionRequest } from './api-auth-app-session';
import { checkRateLimit } from './rate-limit';
import { withoutAppSessionAuthHeaders } from './supabase-session-request';

type Client = SupabaseClient<Database>;
type AdminActor = {
  user: User;
  supabase: Client;
  principal: { user: { id: string; email: string | null }; supabase: Client };
  request?: never;
};
type RequestActor<Target extends AppSessionTargetApp> =
  | (AdminActor & { kind: 'cli' })
  | (AdminActor & { kind: 'app'; target: Target })
  | {
      kind: 'supabase';
      user: User | null;
      supabase: Client;
      request: Request;
      principal?: never;
    };

export class RequestActorError extends Error {
  constructor(readonly status: 401 | 403 | 429) {
    super('Request actor rejected');
  }
}

async function checkAdminActor(
  req: Request,
  user: User,
  kind: 'app' | 'cli',
  prefix: string
) {
  if (await isUserCurrentlySuspended(user.id)) throw new RequestActorError(403);
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const limit = await checkRateLimit(`${prefix}:${kind}:mutate:${user.id}`, {
    windowMs: 60_000,
    maxRequests: 120,
  });
  if (!('allowed' in limit)) throw new RequestActorError(429);
}

function adminActor(user: User, supabase: Client): AdminActor {
  return {
    user,
    supabase,
    principal: { user: { id: user.id, email: user.email ?? null }, supabase },
  };
}

/** Resolves identity before the route performs its own authorization checks. */
export async function resolveRequestActor<Target extends AppSessionTargetApp>(
  req: Request,
  {
    appTargets,
    cliTarget,
    routeParams,
    rateLimitKeyPrefix,
    failClosedSupabaseSuspension = false,
  }: {
    appTargets: readonly Target[];
    cliTarget?: typeof CLI_APP_TARGET_APP;
    routeParams: { wsId: string };
    rateLimitKeyPrefix: string;
    failClosedSupabaseSuspension?: boolean;
  }
): Promise<RequestActor<Target>> {
  const bearer = getBearerAppCoordinationToken(req);
  const preferSupabase =
    !bearer &&
    (getBearerAccessToken(req) || hasSupportedSupabaseAuthCookie(req));
  const bearerRequest = bearer && {
    headers: new Headers({ authorization: `Bearer ${bearer}` }),
    url: req.url,
  };

  // Check logout on the original request before dropping cookies for a bearer.
  if (!preferSupabase && !hasAppLogoutFence(req)) {
    const appRequest = bearerRequest || req;
    const target = appTargets.find((targetApp) =>
      getAppSessionClaimsFromRequest(appRequest, { targetApp })
    );
    if (target) {
      const { resolveSessionAuthContext } = await import('./api-auth');
      const session = await resolveSessionAuthContext(appRequest, {
        allowAppSessionAuth: { targetApp: target },
      });
      if (!session.ok) throw new RequestActorError(401);
      await checkAdminActor(req, session.user, 'app', rateLimitKeyPrefix);
      return {
        kind: 'app',
        target,
        ...adminActor(session.user, session.supabase),
      };
    }
  }

  // CLI authentication uses only the explicit bearer and its dedicated scope.
  if (bearerRequest) {
    if (!cliTarget) throw new RequestActorError(401);
    const verification = await verifyConfiguredAppSessionRequest(
      bearerRequest,
      { targetApp: cliTarget, requiredScope: CLI_APP_ACCESS_SCOPE },
      routeParams
    );
    if (!verification.ok) throw new RequestActorError(401);
    const user = createAppSessionUser(verification.claims);
    await checkAdminActor(req, user, 'cli', rateLimitKeyPrefix);
    const admin = (await createAdminClient({ noCookie: true })) as Client;
    return {
      kind: 'cli',
      ...adminActor(user, attachSupabaseAuthUser(admin, user)),
    };
  }

  const request = preferSupabase
    ? new Request(req.url, {
        method: req.method,
        headers: withoutAppSessionAuthHeaders(req),
      })
    : req;
  const supabase = await createClient(request);
  const { user, authError } = await resolveAuthenticatedSessionUser(supabase);
  const actor = authError ? null : user;
  if (actor) {
    const suspended = failClosedSupabaseSuspension
      ? await isUserCurrentlySuspended(actor.id)
      : (await checkUserSuspension(actor.id)).suspended;
    if (suspended) throw new RequestActorError(403);
  }
  return { kind: 'supabase', user: actor, supabase, request };
}
