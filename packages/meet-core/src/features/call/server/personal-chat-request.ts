import 'server-only';
import type { MeetPersonalAssistantReply } from '@tuturuuu/internal-api/meet-call';
import { GROUNDED_PRIVATE_CHAT_RECEIPT } from './chat-billing';
import { personalChatFinalizationSchema } from '@tuturuuu/realtime/meet/personal-chat-finalization';
import { Effect, Schedule } from '@tuturuuu/utils/effect';
import { MeetCallAccessError } from '../lib/call-access';
import { answerPersonalMeetChat } from './personal-assistant';
import {
  confirmPrivateChatCharge,
  isPrivateChatLedgerTerminal,
  privateChatBillingRequestId,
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
type Receipt = {
  ok?: boolean;
  started?: boolean;
  attempt?: number;
  pending?: boolean;
  supportsFinalization?: boolean;
  settleUnstaged?: boolean;
  text?: string;
  finalization?: unknown;
  notices?: string[];
};
type Input = Omit<Parameters<typeof answerPersonalMeetChat>[1], 'attempt'> & {
  requestId: string;
  startedAt: number;
};
function privateChatReply(text: string, notices?: string[]) {
  if (text === GROUNDED_PRIVATE_CHAT_RECEIPT)
    return { text: '', notices: [...(notices ?? []), 'search_result_expired'] };
  return { text, ...(notices ? { notices } : {}) };
}

/**
 * The room fences generation by request ID and stages the outcome for
 * requester-only recovery before settlement.
 */
export async function requestPersonalMeetChat(
  access: Access,
  input: Input,
  provider?: Parameters<typeof answerPersonalMeetChat>[2]
): Promise<MeetPersonalAssistantReply> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(input))
  );
  const fingerprint = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  let attempt = 0;
  const attemptField = () => (attempt ? { attempt } : {});
  const finishFailed = (afterBillingFence = false) =>
    callRoomService<Receipt>(access, {
      action: 'personal.finish',
      ...(afterBillingFence ? { afterBillingFence: true } : {}),
      ...attemptField(),
      id: input.requestId,
    }).catch(() => undefined);
  const ledgerKey = () => ({
    userId: access.user.id,
    meetingId: access.meeting.id,
    workspaceId: access.meeting.ws_id,
    requestId: input.requestId,
    ...attemptField(),
  });
  const settlementPending = () =>
    new MeetCallAccessError(
      503,
      'AI usage settlement is still pending',
      'MIRA_PRIVATE_SETTLEMENT_PENDING'
    );
  const saveAnswer = async (text: string, notices?: string[]) => {
    const finish = {
      action: 'personal.finish',
      id: input.requestId,
      ...attemptField(),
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
    return privateChatReply(text, notices);
  };
  const replayAnswer = async (text: string, notices?: string[]) => {
    const charge = await confirmPrivateChatCharge({
      requestId: privateChatBillingRequestId(
        access.meeting.id,
        access.user.id,
        input.requestId,
        attempt
      ),
      userId: access.user.id,
      workspaceId: access.meeting.ws_id,
      replay: true,
    }).catch(() => 'pending' as const);
    if (charge === 'pending') throw settlementPending();
    if (charge !== 'charged')
      throw new MeetCallAccessError(
        503,
        'Private Mira could not confirm a credit charge',
        'MIRA_PRIVATE_BILLING_FAILED'
      );
    return privateChatReply(text, notices);
  };
  const recoverSavedAnswer = async (receipt: Receipt) => {
    if (typeof receipt.text === 'string')
      return replayAnswer(receipt.text, receipt.notices);
    const intent = personalChatFinalizationSchema.safeParse(
      receipt.finalization
    );
    if (!intent.success || intent.data.status !== 'succeeded') return undefined;
    const outcome = await reconcilePrivateChatFinalization(
      ledgerKey(),
      intent.data
    ).catch(() => 'pending' as const);
    if (outcome === 'pending') throw settlementPending();
    return outcome === 'succeeded'
      ? saveAnswer(
          intent.data.answer,
          intent.data.candidate?.index === 1
            ? ['model_fallback_used']
            : undefined
        )
      : undefined;
  };
  const terminalFailure = async (afterBillingFence = false) => {
    const finished = await finishFailed(afterBillingFence);
    const recovered = finished && (await recoverSavedAnswer(finished));
    if (recovered) return recovered;
    const refusal = new MeetCallAccessError(
      503,
      'Private Mira could not complete this turn',
      'MIRA_PRIVATE_REQUEST_FAILED'
    );
    if (finished?.ok) refusal.retryWithNewRequestId = true;
    throw refusal;
  };
  const streaming = !!provider?.stream;
  const queueStarted = performance.now();
  let receipt: Receipt = await callRoomService<Receipt>(access, {
    action: 'personal.begin',
    recoverPending: true,
    ...(streaming ? { streamed: true } : {}),
    id: input.requestId,
    startedAt: input.startedAt,
    fingerprint,
  }).catch(async (cause: unknown) => {
    if (
      cause instanceof MeetCallAccessError &&
      cause.code === 'MIRA_PRIVATE_REQUEST_PENDING'
    ) {
      const terminal = await isPrivateChatLedgerTerminal(ledgerKey()).catch(
        () => false
      );
      if (terminal) return terminalFailure();
    }
    throw cause;
  });
  provider?.timing?.record(
    'request_reservation',
    performance.now() - queueStarted
  );
  attempt = receipt.attempt ?? 0;
  if (typeof receipt.text === 'string')
    return replayAnswer(receipt.text, receipt.notices);
  if (receipt.pending) {
    if (await isPrivateChatLedgerTerminal(ledgerKey()).catch(() => false))
      return terminalFailure();
    throw new MeetCallAccessError(
      409,
      'Request already attempted',
      'MIRA_PRIVATE_REQUEST_PENDING'
    );
  }
  if (receipt.settleUnstaged === true) {
    const recovery = await releaseUnstagedPrivateChatHold(ledgerKey()).catch(
      () => 'pending' as const
    );
    if (recovery === 'terminal' || (recovery === 'reclaim' && attempt >= 3))
      return terminalFailure(true);
    if (recovery !== 'reclaim') throw settlementPending();
    receipt = await callRoomService<Receipt>(access, {
      action: 'personal.reclaim',
      id: input.requestId,
      attempt,
      fingerprint,
    });
    attempt = receipt.attempt ?? 0;
  }
  if (receipt.finalization !== undefined) {
    const intent = personalChatFinalizationSchema.safeParse(
      receipt.finalization
    );
    if (!intent.success) throw settlementPending();
    const outcome = await reconcilePrivateChatFinalization(
      ledgerKey(),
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
  const legacyRoom = receipt.supportsFinalization !== true;
  let answer: Awaited<ReturnType<typeof answerPersonalMeetChat>>;
  try {
    answer = await answerPersonalMeetChat(
      {
        userId: access.user.id,
        meeting: access.meeting,
        scenario:
          access.scenarioSessionMode !== undefined &&
          access.scenarioSessionMode !== null,
      },
      { ...input, ...attemptField() },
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
              ...attemptField(),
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
        return reconcilePrivateChatFinalization(ledgerKey(), finalization);
      },
      legacyRoom
    );
  } catch (error) {
    if (
      error instanceof MeetCallAccessError &&
      (error.code === 'MIRA_CREDITS_UNAVAILABLE' ||
        error.code === 'CREDITS_EXHAUSTED' ||
        error.code === 'MIRA_PRIVATE_RECOVERY_UNAVAILABLE')
    ) {
      await callRoomService(access, {
        action: 'personal.release',
        ...attemptField(),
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
  const saved = await saveAnswer(
    answer.grounding ? GROUNDED_PRIVATE_CHAT_RECEIPT : answer.text,
    answer.notices
  );
  return {
    ...(answer.grounding
      ? {
          text: answer.text,
          grounding: answer.grounding,
          ...(answer.notices ? { notices: answer.notices } : {}),
        }
      : saved),
    ...(answer.providerWarning
      ? { providerWarning: answer.providerWarning }
      : {}),
  };
}
