import { resolveSupabaseSessionRequest } from '@tuturuuu/auth/supabase-session-user';
import { isAppSessionIsolatedClient } from '@tuturuuu/supabase/next/server';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export const SESSION_ACTOR_MISMATCH_ERROR =
  'Session actor does not match the request client';

type SessionResolution = {
  authError: Error | null;
  supabase?: TypedSupabaseClient | null;
  user: SupabaseUser | null;
};

async function readClientSessionUserId(supabase: TypedSupabaseClient) {
  try {
    const { authError, user } = await resolveSupabaseSessionRequest(
      undefined,
      supabase
    );
    return authError ? null : (user?.id ?? null);
  } catch {
    return null;
  }
}

/**
 * Route handlers get the actor and the request client as one pair, so both
 * must name the same user. When the resolver authenticated the actor through
 * a client of its own (an app-session token), the request client must be the
 * isolated anonymous client or hold that same user's session. Any other pair
 * comes back as an auth error, so the caller answers 401 before the handler.
 */
export async function refuseDivergentSessionActor<
  TResolution extends SessionResolution,
>(
  supabase: TypedSupabaseClient,
  resolution: TResolution
): Promise<TResolution> {
  const actor = resolution.user;

  if (
    !actor ||
    !resolution.supabase ||
    resolution.supabase === supabase ||
    isAppSessionIsolatedClient(supabase)
  ) {
    return resolution;
  }

  if ((await readClientSessionUserId(supabase)) === actor.id) {
    return resolution;
  }

  return {
    ...resolution,
    authError: new Error(SESSION_ACTOR_MISMATCH_ERROR),
    user: null,
  };
}
