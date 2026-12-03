import 'server-only';
import type { MeetAnalyticsResponse } from '@tuturuuu/internal-api/meet-analytics';
import { meetClassAttendanceEnabled } from '@tuturuuu/realtime/meet';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { participantTimeline } from '../participant-timeline';

/** One read covers at most this many attendance sessions. */
export // PostgREST caps responses at 1,000 rows. Reserve one to detect truncation.
const ATTENDANCE_ROW_LIMIT = 999;
const ACTIVITY_LIMIT = 50;

const readFailed = () =>
  new MeetCallAccessError(
    503,
    'Meeting analytics could not be read',
    'temporary_error_retry'
  );

/**
 * Aggregate analytics for one meeting. Attendance is reduced to counts per
 * time bucket on the server, so no participant name or id leaves it. The
 * caller has already checked that the viewer hosts or administers the room.
 */
export async function readMeetingAnalytics(
  meeting: { id: string; ws_id: string },
  now = new Date()
): Promise<MeetAnalyticsResponse> {
  const db = await createAdminClient({ noCookie: true });
  const attendanceOn = meetClassAttendanceEnabled();
  const [attendance, activities] = await Promise.all([
    attendanceOn
      ? db
          .schema('private')
          .from('meet_attendance_sessions')
          .select('participant_kind, user_id, guest_id, joined_at, left_at')
          .eq('meeting_id', meeting.id)
          .eq('ws_id', meeting.ws_id)
          .order('joined_at', { ascending: true })
          .limit(ATTENDANCE_ROW_LIMIT + 1)
      : null,
    db
      .schema('private')
      .from('meet_activity_instances')
      .select('activity_kind, title, last_used_at')
      .eq('meeting_id', meeting.id)
      .eq('ws_id', meeting.ws_id)
      .order('last_used_at', { ascending: false })
      .limit(ACTIVITY_LIMIT),
  ]);
  if (attendance?.error || activities.error) throw readFailed();
  let participants: MeetAnalyticsResponse['participants'] = {
    kind: 'not_recorded',
  };
  if (attendance) {
    const rows = attendance.data.slice(0, ATTENDANCE_ROW_LIMIT);
    participants = {
      kind: 'recorded',
      ...participantTimeline(
        rows.flatMap((row) => {
          const person = row.user_id ?? row.guest_id;
          if (!person) return [];
          return [
            {
              kind: row.participant_kind === 'guest' ? 'guest' : 'member',
              person,
              joinedAt: row.joined_at,
              leftAt: row.left_at,
            } as const,
          ];
        }),
        now
      ),
      truncated: attendance.data.length > ATTENDANCE_ROW_LIMIT,
    };
  }
  return {
    participants,
    activities: activities.data.map((row) => ({
      kind: row.activity_kind,
      title: row.title,
      lastUsedAt: row.last_used_at,
    })),
  };
}
