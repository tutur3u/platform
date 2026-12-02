import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { AccountPrivateTransport } from '@tuturuuu/utils/account-benefits-server';
import { MeetCallAccessError } from '../lib/call-access';
import {
  type MeetActivityResultAction,
  type MeetActivityResults,
  meetActivityResultsSchema,
} from '../lib/activity-results';

/**
 * Meet activity results through the private RPCs. The RPCs check the actor
 * (meeting creator or active workspace admin manages; everyone else reads only
 * their own released rows), so this layer only passes the signed-in actor.
 */

const STATUS_BY_CODE: Record<string, [number, string]> = {
  '22023': [400, 'Invalid activity result request'],
  '42501': [403, 'Only the host can manage activity results'],
  P0002: [404, 'Activity attempt not found'],
  '55000': [409, 'Results can change only after the activity ends'],
  '40001': [409, 'The answer changed; reload before marking'],
  '54000': [409, 'Activity results limit reached'],
  '53300': [503, 'Activity results are temporarily unavailable'],
};

export function activityResultsError(code: string | undefined) {
  const [status, message] = (code && STATUS_BY_CODE[code]) || [
    500,
    'Activity results request failed',
  ];
  return new MeetCallAccessError(status, message);
}

async function resultsRpc<T>(name: string, args: Record<string, unknown>) {
  const admin = await createAdminClient({ noCookie: true });
  const client = (
    admin as unknown as { schema(name: string): AccountPrivateTransport }
  ).schema('private');
  const result = await client.rpc<T>(name, args);
  if (result.error || result.data === null) {
    if (result.error && !STATUS_BY_CODE[result.error.code ?? ''])
      console.error('Meet activity results RPC failed', {
        rpc: name,
        code: result.error.code,
      });
    throw activityResultsError(result.error?.code ?? 'P0002');
  }
  return result.data;
}

export async function listMeetActivityResults(
  actorId: string,
  meetingId: string
): Promise<MeetActivityResults> {
  const data = await resultsRpc<unknown>('list_meet_activity_results', {
    p_actor_id: actorId,
    p_meeting_id: meetingId,
  });
  const parsed = meetActivityResultsSchema.safeParse(data);
  if (!parsed.success) {
    console.error('Meet activity results payload did not match its schema');
    throw activityResultsError(undefined);
  }
  return parsed.data;
}

export async function applyMeetActivityResultAction(
  actorId: string,
  meetingId: string,
  action: MeetActivityResultAction
) {
  if (action.action === 'release') {
    await resultsRpc('release_meet_activity_attempt', {
      p_actor_id: actorId,
      p_meeting_id: meetingId,
      p_attempt_ref: action.attemptRef,
      p_released: action.released,
    });
    return;
  }
  await resultsRpc('grade_meet_activity_result', {
    p_actor_id: actorId,
    p_result_id: action.resultId,
    p_revision: action.revision,
    p_score: action.score,
    p_feedback: action.score === null ? null : action.feedback || null,
  });
}

/** Stores a manager-only AI draft against the answer revision it read. */
export async function saveMeetActivityResultAiFeedback(
  actorId: string,
  input: { resultId: string; revision: number; feedback: string }
) {
  await resultsRpc('save_meet_activity_result_ai_feedback', {
    p_actor_id: actorId,
    p_result_id: input.resultId,
    p_revision: input.revision,
    p_feedback: input.feedback,
  });
}
