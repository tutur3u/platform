import { getMeetChatModel } from '../../call/server/chat-model';
import 'server-only';
import { resolveAiCredential, type AiCredential } from '@tuturuuu/ai/routing';
import { meetAiCredentialContext } from '../../live-assistant/server/meet-ai-credential-context';
import type { MeetChatModel } from '@tuturuuu/ai/meetings/chat-usage';
import { checkAiCredits } from '@tuturuuu/ai/credits/check-credits';
import { MEET_AI_MODEL } from '@tuturuuu/ai/meetings/usage';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  meetAiBillingWorkspaceId,
  type MeetBillingWorkspaceId,
} from '../../live-assistant/server/mira-billing';
import { Effect, Either, Schedule } from '@tuturuuu/utils/effect';
import { MeetAiError } from './access';

type CreditAllowance = Awaited<ReturnType<typeof checkAiCredits>>;
export type MeetCreditAdmission = {
  workspaceId: string;
  notesModel?: MeetChatModel;
} & (
  | { allowance: CreditAllowance; credential?: AiCredential }
  | { allowance?: never; credential: AiCredential & { billing: 'byok' } }
);

/** Client-safe refusal reasons; anything else stays generic. */
const refusalCodes: Record<string, string> = {
  CREDITS_EXHAUSTED: 'MEET_AI_CREDITS_EXHAUSTED',
  DAILY_LIMIT_REACHED: 'MEET_AI_CREDITS_DAILY_LIMIT',
  MODEL_NOT_ALLOWED: 'MEET_AI_MODEL_NOT_ON_PLAN',
};

class TransientCreditCheck extends Error {}

export function meetCreditRefusal(
  workspaceId: string,
  reason: CreditAllowance['errorCode'],
  viewer?: { userId: string; meetingId: string; isHost: boolean }
) {
  return new MeetAiError(
    402,
    reason === 'CREDITS_EXHAUSTED'
      ? 'The meeting workspace is out of AI credits'
      : 'AI credits unavailable for the meeting workspace',
    refusalCodes[reason ?? ''] ?? 'MEET_AI_CREDITS_UNAVAILABLE',
    undefined,
    viewer ? { ...viewer, workspaceId } : undefined
  );
}

async function readBillingMeeting(meetingId: string) {
  const db = await createAdminClient({ noCookie: true });
  const { data: meeting, error } = await db
    .from('workspace_meetings')
    .select('ws_id, creator_id')
    .eq('id', meetingId)
    .maybeSingle();
  if (error)
    throw new MeetAiError(503, 'Meeting billing workspace unavailable');
  if (!meeting) throw new MeetAiError(404, 'Meeting not found');
  return meeting;
}

export async function transcriptRefusalViewer(
  userId: string,
  meetingId: string,
  workspaceId: string
) {
  const meeting = await readBillingMeeting(meetingId).catch(() => undefined);
  return {
    userId,
    meetingId,
    isHost: meeting?.creator_id === userId && meeting?.ws_id === workspaceId,
  };
}

/**
 * Admit the hosting workspace’s credits before any chunk row exists, so a refusal never
 * leaves a transcript gap. The payer is the given billing workspace, or the
 * meeting workspace when none is given. Only check-infrastructure failures
 * retry: three attempts at most, then a retryable 503 for the client queue.
 */
export async function admitMeetCredits(
  userId: string,
  meetingId: string,
  billingWorkspaceId?: MeetBillingWorkspaceId,
  operation: 'transcription' | 'notes' = 'transcription',
  attempt?: { model?: MeetChatModel; credential: AiCredential }
): Promise<MeetCreditAdmission> {
  const workspaceId =
    billingWorkspaceId ??
    meetAiBillingWorkspaceId(await readBillingMeeting(meetingId));
  const notesModel =
    operation === 'notes'
      ? (attempt?.model ??
        (await getMeetChatModel(workspaceId).catch(() => {
          throw new MeetAiError(
            503,
            'No eligible meeting notes model',
            'MEET_AI_MODEL_UNAVAILABLE'
          );
        })))
      : undefined;
  if (notesModel?.tieredPricing)
    throw new MeetAiError(
      503,
      'Meeting notes model pricing is unavailable',
      'MEET_AI_MODEL_UNAVAILABLE'
    );
  let credential = attempt?.credential;
  if (!credential && operation === 'transcription') {
    const context = await meetAiCredentialContext();
    // With no broker binding the deployed Meet environment key applies.
    if (context.broker) {
      const resolved = await resolveAiCredential(
        {
          feature: 'meet_transcription',
          payerWsId: workspaceId,
          userId,
          provider: 'google',
        },
        context
      );
      if (!resolved.ok) {
        const unavailable = resolved.refusal.code === 'provider_unavailable';
        throw new MeetAiError(
          503,
          'The meeting AI provider is unavailable',
          unavailable ? 'model_unavailable' : resolved.refusal.code,
          undefined,
          {
            ...(await transcriptRefusalViewer(userId, meetingId, workspaceId)),
            workspaceId,
          },
          undefined,
          unavailable ? true : undefined
        );
      }
      credential = resolved;
    }
  }
  if (credential?.billing === 'byok')
    return {
      workspaceId,
      notesModel,
      credential: { ...credential, billing: 'byok' },
    };
  const checked = await Effect.runPromise(
    Effect.either(
      Effect.tryPromise({
        try: async () => {
          const allowance = await checkAiCredits(
            workspaceId,
            notesModel?.id ?? `google/${MEET_AI_MODEL}`,
            'generate',
            { userId }
          );
          if (
            !allowance.allowed &&
            allowance.errorCode === 'CREDIT_CHECK_FAILED'
          )
            throw new TransientCreditCheck();
          return allowance;
        },
        catch: (error) => error,
      }).pipe(
        Effect.retry({ times: 2, schedule: Schedule.exponential('200 millis') })
      )
    )
  );
  if (Either.isLeft(checked))
    throw new MeetAiError(
      503,
      'AI credit check unavailable',
      'MEET_AI_CREDIT_CHECK_FAILED'
    );
  const allowance = checked.right;
  if (!allowance.allowed)
    throw meetCreditRefusal(
      workspaceId,
      allowance.errorCode,
      await transcriptRefusalViewer(userId, meetingId, workspaceId)
    );
  return { workspaceId, allowance, ...(notesModel ? { notesModel } : {}) };
}
