import {
  APP_SESSION_SCOPE,
  verifyAppSessionRequest,
} from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { isCliAppSessionClaims } from './cli-session-claims';

/**
 * App-session options for a request that `getCliCalendarRead` accepted. Never
 * pass them on their own: the origin and method checks live in that function.
 */
export const CLI_CALENDAR_READ_AUTH = {
  requiredScope: CLI_APP_ACCESS_SCOPE,
  targetApp: CLI_APP_TARGET_APP,
} as const;

export type CliCalendarRead = { userId: string };

/**
 * The CLI session behind a Calendar read, or null.
 *
 * CLI tokens carry the `platform` audience, which Calendar does not accept.
 * Only GET handlers that opt in call this, so CLI writes stay refused. The
 * signed origin and scope keep other `platform` tokens out, and a request that
 * also carries a Calendar or Tasks session keeps using that session.
 */
export function getCliCalendarRead(request: Request): CliCalendarRead | null {
  if (request.method !== 'GET') return null;
  if (
    verifyAppSessionRequest(request, { targetApp: ['calendar', 'tasks'] }).ok
  ) {
    return null;
  }

  const session = verifyAppSessionRequest(request, CLI_CALENDAR_READ_AUTH);
  if (
    !session.ok ||
    !isCliAppSessionClaims(session.claims) ||
    !session.claims.scopes.includes(APP_SESSION_SCOPE)
  ) {
    return null;
  }

  return { userId: session.claims.sub };
}

/**
 * Requires `manage_calendar` for a CLI read on a route whose other callers
 * need only workspace membership. Returns the refusal, or null when allowed.
 */
export async function refuseCliCalendarRead({
  cliRead,
  supabase,
  userId,
  wsId,
}: {
  cliRead: CliCalendarRead;
  supabase: TypedSupabaseClient;
  userId: string;
  wsId: string;
}): Promise<NextResponse | null> {
  if (cliRead.userId !== userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data: hasPermission, error } = await supabase.rpc(
    'has_workspace_permission',
    {
      p_ws_id: wsId,
      p_user_id: userId,
      p_permission: 'manage_calendar',
    }
  );

  if (error) {
    console.error('Failed to verify CLI calendar permission', { error });
    return NextResponse.json(
      { error: 'Failed to verify calendar permission' },
      { status: 500 }
    );
  }

  return hasPermission
    ? null
    : NextResponse.json(
        { error: 'You do not have permission to manage calendar' },
        { status: 403 }
      );
}
