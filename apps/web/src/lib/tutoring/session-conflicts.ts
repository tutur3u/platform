import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { getAdjacentSessionDates } from '@/legacy-api-routes/v1/workspaces/[wsId]/tutoring/sessions/session-create-helpers';
import {
  findConflictsWithExistingSessions,
  TUTORING_CONFLICT_SESSION_COLUMNS,
  type TutoringSessionConflict,
  type TutoringSessionSlotInput,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/tutoring/shared';

/**
 * Saved sessions that one session, in `slot`, would clash with: the same
 * learner overlapping, or the same teacher in a different overlapping slot.
 * The session itself and cancelled sessions never count.
 */
export async function findSessionConflicts({
  normalizedWsId,
  sbAdmin,
  sessionId,
  slot,
}: {
  normalizedWsId: string;
  sbAdmin: TypedSupabaseClient;
  sessionId: string;
  slot: TutoringSessionSlotInput;
}): Promise<
  | { conflicts: TutoringSessionConflict[]; error: null }
  | { conflicts: null; error: unknown }
> {
  const client = sbAdmin.schema('private');
  const sessionDates = getAdjacentSessionDates(slot.sessionDate);
  const teacherQuery = slot.teacherUserId
    ? client
        .from('workspace_tutoring_sessions')
        .select(TUTORING_CONFLICT_SESSION_COLUMNS)
        .eq('ws_id', normalizedWsId)
        .in('session_date', sessionDates)
        .eq('teacher_user_id', slot.teacherUserId)
        .neq('id', sessionId)
    : Promise.resolve({ data: [], error: null });
  const studentQuery = client
    .from('workspace_tutoring_sessions')
    .select(TUTORING_CONFLICT_SESSION_COLUMNS)
    .eq('ws_id', normalizedWsId)
    .in('session_date', sessionDates)
    .eq('student_user_id', slot.studentUserId)
    .neq('id', sessionId);

  const [teacherResult, studentResult] = await Promise.all([
    teacherQuery,
    studentQuery,
  ]);
  const error = teacherResult.error ?? studentResult.error;
  if (error) return { conflicts: null, error };

  const rows = new Map<string, (typeof studentResult.data)[number]>();
  for (const row of [
    ...(teacherResult.data ?? []),
    ...(studentResult.data ?? []),
  ])
    rows.set(row.id, row);
  return {
    conflicts: findConflictsWithExistingSessions([slot], [...rows.values()]),
    error: null,
  };
}

/** The 409 every tutoring write answers with when a slot is already taken. */
export function existingConflictResponse(conflicts: TutoringSessionConflict[]) {
  return NextResponse.json(
    {
      message: 'Scheduling conflict detected with existing sessions',
      code: 'SCHEDULING_CONFLICT',
      conflictSource: 'existing',
      conflicts,
    },
    { status: 409 }
  );
}
