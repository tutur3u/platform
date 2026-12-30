import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import { readHabitTrackerAccess } from '@/lib/habit-trackers/access';
import { habitTrackerErrorResponse } from '@/lib/habit-trackers/route-utils';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  const { wsId: id } = await params;
  let supabase = await createClient(req);

  const {
    user,
    authError,
    supabase: sessionSupabase,
  } = await resolveAuthenticatedSessionUser(supabase);
  if (sessionSupabase) supabase = sessionSupabase;

  if (authError || !user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const sbAdmin = await createAdminClient();
  const wsId = await normalizeWorkspaceId(id, supabase);

  const membership = await verifyWorkspaceMembershipType({
    wsId: wsId,
    userId: user.id,
    supabase: sbAdmin,
  });

  if (membership.error === 'membership_lookup_failed') {
    return NextResponse.json(
      { message: 'Failed to verify workspace access' },
      { status: 500 }
    );
  }

  if (!membership.ok) {
    return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
  }

  // Only the phone asks this, before it shows its page of habit trackers.
  try {
    const { isOn } = await readHabitTrackerAccess(sbAdmin, wsId);
    return NextResponse.json({ enabled: isOn });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
