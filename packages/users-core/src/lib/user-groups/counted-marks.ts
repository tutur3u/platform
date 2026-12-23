import 'server-only';

import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  marksBesideLessonMark,
  withoutSupersededMarks,
} from './attendance-marks';
import { completeSessionRead } from './session-complete-read';
import { addDays, privateClient, toIsoDate } from './session-schedule-data';
import type { SessionRow } from './session-schedule-types';

interface StudentMark {
  date: string;
  group_id: string;
  session_id: string | null;
}

/**
 * The marks of one student that count, see `withoutSupersededMarks`. Scheduled
 * lessons are read only when a day has marks both with and without a lesson.
 */
export async function listCountedMarks<T extends StudentMark>(
  supabase: TypedSupabaseClient,
  wsId: string,
  marks: T[]
): Promise<T[]> {
  const unclear = marksBesideLessonMark(marks);
  if (unclear.length === 0) return marks;

  const days = unclear.map(({ date }) => date).sort();
  const groupIds = Array.from(new Set(unclear.map((mark) => mark.group_id)));
  const { data } = await completeSessionRead<
    Pick<SessionRow, 'group_id' | 'id' | 'start_timezone' | 'starts_at'>
  >(() =>
    privateClient(supabase)
      .from('workspace_user_group_sessions')
      .select('id, group_id, starts_at, start_timezone', { count: 'exact' })
      .eq('ws_id', wsId)
      .in('group_id', groupIds)
      .eq('status', 'scheduled')
      // A day in any time zone lies within a day either side of the UTC day.
      .gte('starts_at', `${addDays(days[0]!, -1)}T00:00:00Z`)
      .lte('starts_at', `${addDays(days.at(-1)!, 2)}T00:00:00Z`)
  );

  return withoutSupersededMarks(
    marks,
    data.map(({ group_id, id, start_timezone, starts_at }) => ({
      date: toIsoDate(starts_at, start_timezone),
      group_id,
      id,
    }))
  );
}
