import { verifyAppSessionRequest } from '@tuturuuu/auth/app-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { PERSONAL_WORKSPACE_SLUG } from '@tuturuuu/utils/constants';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import {
  CLI_CALENDAR_READ_AUTH,
  getCliCalendarRead,
} from '@/lib/cli-calendar-read';

type CalendarEventManagementAccess =
  | { error: NextResponse }
  | {
      sbAdmin: TypedSupabaseClient;
      userId: string;
      wsId: string;
      /**
       * Set only with allowMeetMeetingWrite: the write came from Meet, so the
       * route narrows it to meeting events.
       */
      viaMeet?: boolean;
    };

export async function authorizeCalendarEventManagement(
  request: Request,
  rawWsId: string,
  options?: {
    /** Accept a CLI session for a GET. */
    allowCliRead?: boolean;
    allowMailPreviewSession?: boolean;
    allowMeetPersonalRead?: boolean;
    /**
     * Accept a Meet session for a write. The route must then confirm the
     * event belongs to a Tuturuuu meeting with isMeetingCalendarEvent.
     */
    allowMeetMeetingWrite?: boolean;
  }
): Promise<CalendarEventManagementAccess> {
  // Use the signed audience, never editable user metadata, to narrow Meet reads.
  const meetSession =
    options?.allowMeetPersonalRead && request.method === 'GET'
      ? verifyAppSessionRequest(request, { targetApp: 'meet' })
      : null;
  const isMeetRead = meetSession?.ok === true;
  const meetWriteSession =
    options?.allowMeetMeetingWrite && request.method !== 'GET'
      ? verifyAppSessionRequest(request, { targetApp: 'meet' })
      : null;
  const isMeetWrite = meetWriteSession?.ok === true;
  const cliRead =
    options?.allowCliRead && !isMeetRead ? getCliCalendarRead(request) : null;
  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: cliRead
      ? CLI_CALENDAR_READ_AUTH
      : {
          targetApp:
            isMeetRead || isMeetWrite
              ? ['calendar', 'tasks', 'meet']
              : options?.allowMailPreviewSession
                ? ['calendar', 'tasks', 'mail']
                : ['calendar', 'tasks'],
        },
  });
  if (!auth.ok) return { error: auth.response } as const;

  const { user, supabase } = auth;
  if (
    (isMeetRead && meetSession.claims.sub !== user.id) ||
    (isMeetWrite && meetWriteSession.claims.sub !== user.id) ||
    (cliRead && cliRead.userId !== user.id)
  )
    return {
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  const isPersonalSlug =
    rawWsId.trim().toLowerCase() === PERSONAL_WORKSPACE_SLUG;
  let wsId: string;
  if (isPersonalSlug || isMeetRead) {
    const { data: personalWorkspace, error: personalWorkspaceError } =
      await supabase
        .from('workspaces')
        .select('id, workspace_members!inner(user_id, type)')
        .eq('personal', true)
        .eq('workspace_members.user_id', user.id)
        .eq('workspace_members.type', 'MEMBER')
        .maybeSingle();

    if (personalWorkspaceError) {
      console.error('Failed to resolve personal workspace', {
        error: personalWorkspaceError,
      });
      return {
        error: NextResponse.json(
          { error: 'Failed to resolve workspace' },
          { status: 500 }
        ),
      } as const;
    }
    if (!personalWorkspace) {
      return {
        error: NextResponse.json(
          { error: 'Personal workspace not found' },
          { status: 404 }
        ),
      } as const;
    }
    wsId = personalWorkspace.id;
  } else {
    try {
      wsId = await normalizeWorkspaceId(rawWsId, supabase);
    } catch (error) {
      console.error('Failed to normalize workspace identifier', error);
      return {
        error: NextResponse.json(
          { error: 'Failed to resolve workspace' },
          { status: 500 }
        ),
      } as const;
    }
  }
  if (isMeetRead && !isPersonalSlug) {
    let requestedWsId: string;
    try {
      requestedWsId = await normalizeWorkspaceId(rawWsId, supabase);
    } catch {
      return {
        error: NextResponse.json(
          { error: 'Failed to resolve workspace' },
          { status: 500 }
        ),
      };
    }
    if (requestedWsId !== wsId)
      return {
        error: NextResponse.json(
          { error: 'Personal workspace access required' },
          { status: 403 }
        ),
      };
  }
  const membership = await verifyWorkspaceMembershipType({
    wsId,
    userId: user.id,
    supabase,
  });

  if (membership.error === 'membership_lookup_failed') {
    return {
      error: NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      ),
    } as const;
  }

  if (!membership.ok) {
    return {
      error: NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      ),
    } as const;
  }

  const { data: hasPermission, error: permissionError } = await supabase.rpc(
    'has_workspace_permission',
    {
      p_ws_id: wsId,
      p_user_id: user.id,
      p_permission: 'manage_calendar',
    }
  );

  if (permissionError) {
    console.error('Failed to verify calendar event permission', {
      error: permissionError,
    });
    return {
      error: NextResponse.json(
        { error: 'Failed to verify calendar permission' },
        { status: 500 }
      ),
    } as const;
  }

  if (!hasPermission) {
    return {
      error: NextResponse.json(
        { error: 'You do not have permission to manage calendar' },
        { status: 403 }
      ),
    } as const;
  }

  return {
    sbAdmin: await createAdminClient({ noCookie: true }),
    userId: user.id,
    wsId,
    ...(options?.allowMeetMeetingWrite ? { viaMeet: isMeetWrite } : {}),
  } as const;
}

/** Whether an event in the workspace is the Calendar entry of a Meet room. */
export async function isMeetingCalendarEvent(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  eventId: string
) {
  const { data, error } = await sbAdmin
    .from('workspace_calendar_events')
    .select('scheduling_metadata')
    .eq('id', eventId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw error;
  const metadata = data?.scheduling_metadata;
  return (
    !!metadata &&
    typeof metadata === 'object' &&
    !Array.isArray(metadata) &&
    metadata.type === 'tuturuuu_meeting' &&
    typeof metadata.meeting_id === 'string'
  );
}
