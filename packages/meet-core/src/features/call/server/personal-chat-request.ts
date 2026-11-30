import 'server-only';
import { personalChatFinalizationSchema } from '@tuturuuu/realtime/meet/personal-chat-finalization';
import { Effect, Schedule } from '@tuturuuu/utils/effect';
import { MeetCallAccessError } from '../lib/call-access';
import { answerPersonalMeetChat } from './personal-assistant';
import {
  isPrivateChatBillingFailureSettled,
  privateChatFinalization,
  reconcilePrivateChatFinalization,
  releaseUnstagedPrivateChatHold,
} from './private-chat-billing-receipt';
import { callRoomService, type SignedInMeetCallAccess } from './room-service';

const terminalGenerationFailures = new Set([
  'MIRA_PRIVATE_CONTENT_FILTERED',
  'MIRA_PRIVATE_MODEL_UNAVAILABLE',
  'MIRA_PRIVATE_OUTPUT_LIMIT',
  'MIRA_PRIVATE_PROVIDER_FAILED',
  'MIRA_PRIVATE_RATE_LIMITED',
  'CREDIT_CHECK_FAILED',
  'DAILY_LIMIT_REACHED',
  'MODEL_NOT_ALLOWED',
  'model_unavailable',
  'model_not_on_plan',
  'rate_limited',
  'temporary_error_retry',
  'provider_not_configured',
  'credit_source_revoked',
]);

type Access = SignedInMeetCallAccess;
type Input = Parameters<typeof answerPersonalMeetChat>[1] & {
  requestId: string;
  startedAt: number;
};
/**
 * The room fences generation by request ID. Streaming stages its outcome
 * for requester-only recovery. JSON settles directly before saving.
 */
export async function requestPersonalMeetChat(
  access: Access,
  input: Input,
  provider?: Parameters<typeof answerPersonalMeetChat>[2]
) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(input))
  );
  const fingerprint = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  const finishFailed = () =>
    callRoomService<{ ok?: boolean }>(access, {
      action: 'personal.finish',
      id: input.requestId,
    }).catch(() => undefined);
  const queueStarted = performance.now();
  const ledgerKey = {
    userId: access.user.id,
    meetingId: access.meeting.id,
    workspaceId: access.meeting.ws_id,
    requestId: input.requestId,
  };
  const settlementPending = () =>
    new MeetCallAccessError(
      503,
      'AI usage settlement is still pending',
      'MIRA_PRIVATE_SETTLEMENT_PENDING'
    );
  const terminalFailure = async () => {
    if (!(await finishFailed())?.ok) throw settlementPending();
    const refusal = new MeetCallAccessError(
      503,
      'Private Mira could not complete this turn',
      'MIRA_PRIVATE_REQUEST_FAILED'
    );
    refusal.retryWithNewRequestId = true;
    throw refusal;
  };
  const saveAnswer = async (text: string, notices?: string[]) => {
    const finish = {
      action: 'personal.finish',
      id: input.requestId,
      text,
      ...(notices ? { notices } : {}),
    };
    await Effect.runPromise(
      Effect.tryPromise(() => callRoomService(access, finish)).pipe(
        Effect.retry({
          times: 2,
          schedule: Schedule.exponential('100 millis'),
        }),
        Effect.catchAll(() =>
          Effect.sync(() =>
            console.warn('Meet private answer recovery storage unavailable')
          )
        )
      )
    );
    return { text, ...(notices ? { notices } : {}) };
  };
  const streaming = !!provider?.stream;
  const queueStarted = performance.now();
  const receipt = await callRoomService<{
    started?: boolean;
    supportsFinalization?: boolean;
    settleUnstaged?: boolean;
    text?: string;
    finalization?: unknown;
    notices?: string[];
  }>(access, {
    action: 'personal.begin',
    ...(streaming ? { streamed: true } : {}),
    id: input.requestId,
    startedAt: input.startedAt,
    fingerprint,
  }).catch(async (cause: unknown) => {
    if (
      cause instanceof MeetCallAccessError &&
      cause.code === 'MIRA_PRIVATE_REQUEST_PENDING' &&
      (await isPrivateChatBillingFailureSettled(ledgerKey).catch(() => false))
    )
      return terminalFailure();
    throw cause;
  });
  if (typeof receipt.text === 'string') {
    return {
      text: receipt.text,
      ...(receipt.notices ? { notices: receipt.notices } : {}),
    };
  }
  if (receipt.settleUnstaged === true) {
    if (await releaseUnstagedPrivateChatHold(ledgerKey).catch(() => false))
      return terminalFailure();
    throw settlementPending();
  }
  if (receipt.finalization !== undefined) {
    const intent = personalChatFinalizationSchema.safeParse(
      receipt.finalization
    );
    if (!intent.success) throw settlementPending();
    const outcome = await reconcilePrivateChatFinalization(
      ledgerKey,
      intent.data
    ).catch(() => 'pending' as const);
    if (outcome === 'succeeded' && intent.data.status === 'succeeded')
      return saveAnswer(
        intent.data.answer,
        intent.data.candidate?.index === 1 ? ['model_fallback_used'] : undefined
      );
    // The active request may still be running the next model.
    if (outcome === 'failed' && !intent.data.candidate?.canFallback)
      return terminalFailure();
    throw settlementPending();
  }
  if (!receipt.started)
    throw new MeetCallAccessError(409, 'Request already attempted');
  if (streaming && receipt.supportsFinalization !== true) {
    // Old Realtime instances cannot stage the answer. Release the unused
    // claim so the same request can be retried after the rollout.
    await callRoomService(access, {
      action: 'personal.release',
      id: input.requestId,
      fingerprint,
    }).catch(() => undefined);
    throw settlementPending();
  }
  let answer: Awaited<ReturnType<typeof answerPersonalMeetChat>>;
  try {
    answer = await answerPersonalMeetChat(
      { userId: access.user.id, meeting: access.meeting },
      input,
      provider,
      async (settlement, text, candidate) => {
        const finalization = privateChatFinalization(
          settlement,
          text?.slice(0, 16_000),
          candidate
        );
        const staged = await Effect.runPromise(
          Effect.tryPromise(() =>
            callRoomService<{ ok?: boolean }>(access, {
              action: 'personal.stage',
              id: input.requestId,
              fingerprint,
              finalization,
            })
          ).pipe(
            Effect.retry({
              times: 1,
              schedule: Schedule.exponential('100 millis'),
            })
          )
        );
        if (!staged.ok) return 'pending';
        return reconcilePrivateChatFinalization(ledgerKey, finalization);
      }
    );
  } catch (error) {
    if (
      error instanceof MeetCallAccessError &&
      (error.code === 'MIRA_CREDITS_UNAVAILABLE' ||
        error.code === 'CREDITS_EXHAUSTED')
    ) {
      await callRoomService(access, {
        action: 'personal.release',
        id: input.requestId,
        fingerprint,
      }).catch(() => undefined);
    } else if (
      error instanceof MeetCallAccessError &&
      (error.aiBillingSettled ||
        (error.code && terminalGenerationFailures.has(error.code)))
    ) {
      // The next attempt can use a new ID only after the room reports a
      // terminal receipt. An uncertain write keeps the original receipt ID.
      const finished = await finishFailed();
      if (finished?.ok) error.retryWithNewRequestId = true;
    }
    throw error;
  }
  return {
    ...(await saveAnswer(answer.text, answer.notices)),
    ...(answer.providerWarning
      ? { providerWarning: answer.providerWarning }
      : {}),
  };
}
