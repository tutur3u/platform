import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { canReadWorkspaceTasks } from '@tuturuuu/utils/workspace-task-read-access';
import { NextResponse } from 'next/server';

interface CalendarTaskWorkspaceAccess {
  /** Reads workspaces and members regardless of the caller. */
  sbAdmin: TypedSupabaseClient;
  /** The caller's client, used for the MEMBER-type check. */
  supabase: TypedSupabaseClient;
  userId: string;
  wsId: string;
  messages: { lookupFailed: string; denied: string };
}

/**
 * The response that refuses a caller who may not schedule this workspace's
 * tasks, or null when the caller is admitted.
 *
 * The caller needs a MEMBER row. In a personal workspace they must also be
 * its creator: a member row there is not enough, and these routes read the
 * tasks through the service role, which the task RPCs' own check skips.
 */
export async function refuseCalendarTaskWorkspace({
  sbAdmin,
  supabase,
  userId,
  wsId,
  messages,
}: CalendarTaskWorkspaceAccess): Promise<NextResponse | null> {
  const memberCheck = await verifyWorkspaceMembershipType({
    wsId,
    userId,
    supabase,
  });
  if (memberCheck.error === 'membership_lookup_failed') {
    return NextResponse.json({ error: messages.lookupFailed }, { status: 500 });
  }
  if (!memberCheck.ok) {
    return NextResponse.json({ error: messages.denied }, { status: 403 });
  }

  let canReadTasks: boolean;
  try {
    canReadTasks = await canReadWorkspaceTasks(sbAdmin, userId, wsId);
  } catch {
    return NextResponse.json({ error: messages.lookupFailed }, { status: 500 });
  }
  return canReadTasks
    ? null
    : NextResponse.json({ error: messages.denied }, { status: 403 });
}
