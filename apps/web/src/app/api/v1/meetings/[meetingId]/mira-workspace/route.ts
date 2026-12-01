import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { withSessionAuth } from '@/lib/api-auth';

const noStore = { 'Cache-Control': 'private, no-store' };
const notFound = () =>
  NextResponse.json(
    { message: 'Meeting not found' },
    { status: 404, headers: noStore }
  );

/**
 * The workspace that hosts a meeting, for the Meet AI fix tools
 * (`ttr meet ai status|fix room:<id>`). Full members of that workspace and
 * verified Tuturuuu staff may read it; everyone else gets the same 404 as a
 * missing meeting.
 */
export const GET = withSessionAuth<{ meetingId: string }>(
  async (_request, { user }, { meetingId }) => {
    await connection();
    if (!z.uuid().safeParse(meetingId).success || !user?.id) return notFound();
    try {
      const db = await createAdminClient({ noCookie: true });
      const { data: meeting, error } = await db
        .from('workspace_meetings')
        .select('ws_id')
        .eq('id', meetingId)
        .maybeSingle();
      if (error) throw new Error('Meeting lookup failed');
      if (!meeting?.ws_id) return notFound();
      const [membership, identity] = await Promise.all([
        db
          .from('workspace_members')
          .select('user_id')
          .eq('ws_id', meeting.ws_id)
          .eq('user_id', user.id)
          .eq('type', 'MEMBER')
          .maybeSingle(),
        db.auth.admin.getUserById(user.id),
      ]);
      const member = !membership.error && !!membership.data;
      const staff =
        !identity.error &&
        identity.data.user?.id === user.id &&
        isVerifiedTuturuuuStaffSession(identity.data.user);
      if (!member && !staff) return notFound();
      return NextResponse.json(
        { meetingId, workspaceId: meeting.ws_id },
        { headers: noStore }
      );
    } catch (error) {
      console.error('Failed to resolve the meeting workspace', error);
      return NextResponse.json(
        { message: 'Meeting lookup is unavailable' },
        { status: 503, headers: noStore }
      );
    }
  },
  { allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH, rateLimitKind: 'read' }
);
