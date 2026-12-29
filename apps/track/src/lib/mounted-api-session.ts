import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { checkUserSuspension } from '@tuturuuu/utils/abuse-protection/user-suspension';
import {
  getAppMountBasePaths,
  SHARED_APP_ORIGIN,
} from '@tuturuuu/utils/app-mounts';
import { type NextRequest, NextResponse } from 'next/server';
import type { SessionAuthResolution } from './api-auth';

export type TrackApiRequest = Pick<NextRequest, 'headers' | 'url'> &
  Partial<Pick<NextRequest, 'nextUrl'>>;

// The mount owns the provider cookie. Never fall back to a second identity.
export async function mountedApiSession(
  request: TrackApiRequest
): Promise<SessionAuthResolution | null> {
  const url = request.nextUrl;
  if (
    !url ||
    url.origin !== SHARED_APP_ORIGIN ||
    !getAppMountBasePaths('track').includes(url.basePath) ||
    !url.pathname.startsWith('/api/')
  )
    return null;
  if (request.headers.has('authorization'))
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  const supabase = await createClient(request);
  const { user, authError } = await resolveAuthenticatedSessionUser(supabase);
  if (authError || !user)
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  const suspension = await checkUserSuspension(user.id);
  if (suspension.suspended)
    return {
      ok: false,
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    };
  return { ok: true, user, supabase };
}
