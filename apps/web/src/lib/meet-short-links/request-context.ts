import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import {
  getHostMeetingTier,
  isVerifiedMeetCreator,
} from '@tuturuuu/utils/meet-duration';
import { meetShortLinksEnabled } from '@tuturuuu/utils/meet-short-link-policy';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { MeetShortLinkError, type MeetShortLinkContext } from './service';
import { createSupabaseMeetShortLinkRepository } from './supabase-repository';

type Resolution =
  | { ok: true; ctx: MeetShortLinkContext }
  | { ok: false; response: NextResponse };

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

function denied(error: string, status: number): Resolution {
  return {
    ok: false,
    response: NextResponse.json(
      { error },
      { headers: NO_STORE_HEADERS, status }
    ),
  };
}

async function isWorkspaceAdmin(
  admin: TypedSupabaseClient,
  wsId: string,
  userId: string
) {
  const { data, error } = await admin.rpc('has_workspace_permission', {
    p_ws_id: wsId,
    p_user_id: userId,
    p_permission: 'admin',
  });
  if (error) throw new MeetShortLinkError('unavailable');
  return data === true;
}

/**
 * Resolve a workspace member's short-link context for one meeting. Staff
 * status comes from the subject-bound Auth record and eligibility from the
 * stored meeting host's plan, never from caller-supplied claims.
 */
export async function resolveMeetShortLinkContext(
  request: NextRequest,
  params: Promise<{ wsId: string; meetingId: string }>
): Promise<Resolution> {
  const { wsId: rawWsId, meetingId } = await params;
  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: { targetApp: 'meet' },
  });
  if (!auth.ok) return { ok: false, response: auth.response };
  const { supabase, user } = auth;
  if (user.is_anonymous) return denied('Workspace access denied', 403);

  let wsId: string;
  try {
    wsId = await normalizeWorkspaceId(rawWsId, supabase, request);
  } catch {
    return denied('invalid_workspace', 422);
  }
  const member = await verifyWorkspaceMembershipType({
    wsId,
    userId: user.id,
    supabase,
  });
  if (member.error === 'membership_lookup_failed')
    return denied('Failed to verify workspace access', 500);
  if (!member.ok) return denied('Workspace access denied', 403);

  if (!z.uuid().safeParse(meetingId).success)
    return denied('invalid_request', 400);

  const admin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const { data: meeting, error } = await admin
    .from('workspace_meetings')
    .select('id, creator_id, time')
    .eq('id', meetingId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) return denied('unavailable', 503);
  if (!meeting) return denied('not_found', 404);

  try {
    const verifiedUser = await getVerifiedAuthUser(admin, user.id);
    if (!verifiedUser) return denied('unavailable', 503);
    if (verifiedUser.is_anonymous)
      return denied('Workspace access denied', 403);
    const staff = isVerifiedTuturuuuStaffSession(verifiedUser);
    // Off until ttr.gg resolves /meet/{code}; then staff or a paid host.
    const eligible =
      meetShortLinksEnabled() &&
      (staff ||
        (await isVerifiedMeetCreator(meeting.creator_id, admin)) ||
        (await getHostMeetingTier(meeting.creator_id)) !== 'FREE');
    const manager =
      meeting.creator_id === user.id ||
      (await isWorkspaceAdmin(admin, wsId, user.id));
    return {
      ok: true,
      ctx: {
        repo: createSupabaseMeetShortLinkRepository(admin),
        wsId,
        meetingId: meeting.id,
        meetingTime: meeting.time,
        actorId: user.id,
        staff,
        eligible,
        manager,
      },
    };
  } catch {
    return denied('unavailable', 503);
  }
}

export function meetShortLinkErrorResponse(error: unknown) {
  if (error instanceof MeetShortLinkError)
    return NextResponse.json(
      { error: error.code, code: error.code },
      { headers: NO_STORE_HEADERS, status: error.status }
    );
  console.error('Meeting short link request failed', error);
  return NextResponse.json(
    { error: 'unavailable' },
    { headers: NO_STORE_HEADERS, status: 503 }
  );
}
