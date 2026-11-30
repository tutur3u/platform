import type { AiCredential } from '@tuturuuu/ai/routing';
import { meetAiCredentialMetadata } from '../../live-assistant/server/meet-ai-credential-metadata';
import { MeetAiProviderAttemptError } from '../../live-assistant/server/meet-ai-provider-failure';
import 'server-only';
import type { AssistantTiming } from './assistant-timing';
import type { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import type { MeetChatModel } from '@tuturuuu/ai/meetings/chat-usage';
import {
  beginAiStudioRun,
  calculateAiStudioUsageCost,
  recordAiStudioRunStep,
  settleAiStudioRun,
  type SettleAiStudioRunInput,
} from '@tuturuuu/ai/studio/metering';
import { Effect } from '@tuturuuu/utils/effect';
import { MEETING_APP } from '../../../runtime';
import { MeetCallAccessError } from '../lib/call-access';
import type { MeetChatLedgerOutcome } from './meet-chat-ledger';
import {
  confirmPrivateChatCharge,
  rememberPrivateChatFailedSettlement,
} from './private-chat-billing-receipt';
import {
  type RoomBillingKey,
  type RoomChatProviderBilling,
  trackRoomChatBilling,
  privateChatRecoveryAvailable,
  trackMeetChatBilling,
} from './room-chat-billing-receipt';

type Answer = Awaited<ReturnType<typeof answerMeetChat>>;
export type FinalizeMeetChat = (
  settlement: SettleAiStudioRunInput,
  answer?: string
) => Promise<MeetChatLedgerOutcome>;
export type PrivateMeetChatAttempt = {
  index: 0 | 1;
  payerWorkspaceId: string;
  canFallback?: true;
};
export type FinalizePrivateMeetChat = (
  settlement: SettleAiStudioRunInput,
  answer?: string,
  attempt?: PrivateMeetChatAttempt
) => Promise<MeetChatLedgerOutcome>;
/** Usage measured from provider responses received before a failure. */
export type ObservedMeetUsage = Pick<
  Answer,
  'costUsd' | 'searchCount' | 'usage'
>;
const OBSERVED = Symbol.for('tuturuuu.meet.observedUsage');

/** Attach usage observed before `error` so settlement can bill it. */
export function withObservedUsage(
  error: unknown,
  observed: ObservedMeetUsage | null | undefined
) {
  if (observed && error && typeof error === 'object')
    Reflect.set(error, OBSERVED, observed);
  return error;
}

function observedUsage(error: unknown): ObservedMeetUsage | undefined {
  return error && typeof error === 'object'
    ? (Reflect.get(error, OBSERVED) as ObservedMeetUsage | undefined)
    : undefined;
}
/** Charge the reservation itself, never a second deduction against held credits. */
export async function billMeetChat(
  input: {
    userId: string;
    workspaceId: string;
    model: MeetChatModel;
    maxOutputTokens: number;
    inputBudget: number;
    remainingCredits: number;
    requestId: string;
    meetingId?: string;
    privateChat?: true;
    legacyPrivateChat?: boolean;
    finalizeChat?: FinalizeMeetChat;
    roomBilling?: RoomBillingKey;
    finalizePrivateChat?: FinalizePrivateMeetChat;
    credential?: AiCredential;
    candidate?: { index: 0 | 1; hasNext: boolean };
    allowSearch: boolean;
    onReserved?: () => void;
    onSearchCreditsUnavailable?: () => void;
    timing?: AssistantTiming;
  },
  generate: (
    allowSearch: boolean,
    providerBilling?: RoomChatProviderBilling
  ) => Promise<Answer>
): Promise<Answer> {
  const metadata = {
    ...meetAiCredentialMetadata(input.credential),
    app: MEETING_APP,
    source: `${MEETING_APP}_mira${input.privateChat || !input.meetingId ? '_personal' : ''}`,
    ...(input.meetingId ? { meetingId: input.meetingId } : {}),
    ...(onReserved
      ? {
          meet_stream_settlement: {
            state: 'pending',
            recovery: 'reservation_expiry',
          },
        }
      : {}),
  };
  const base = await calculateAiStudioUsageCost({
    workspaceId: input.workspaceId,
    modelId: input.model.id,
    inputTokens: input.inputBudget,
    outputTokens: input.maxOutputTokens,
    reasoningTokens: input.maxOutputTokens,
  });
  let reservedCredits = base.billedCredits;
  let allowSearch = false;
  if (input.allowSearch && MEETING_APP !== 'parley') {
    // publicMeetSearch permits one provider attempt per answer.
    const search = await calculateAiStudioUsageCost({
      workspaceId: input.workspaceId,
      modelId: input.model.id,
      searchCount: input.model.providerModelId.startsWith('gemini-2.5')
        ? 1
        : 10,
    });
    if (reservedCredits + search.billedCredits <= input.remainingCredits) {
      reservedCredits += search.billedCredits;
      allowSearch = true;
    }
  }
  const run = await beginAiStudioRun({
    actorId: input.userId,
    workspaceId: input.workspaceId,
    modelId: input.model.id,
    feature: 'chat',
    requestId: input.requestId,
    idempotencyKey: input.requestId,
    rejectExisting: true,
    reservedCredits: Math.max(1, Math.ceil(reservedCredits)),
    metadata,
  });
  input.timing?.record('billing_reserve', performance.now() - reserveStarted);
  const tracking = input.roomBilling
    ? trackRoomChatBilling(input.roomBilling, run.runId, metadata)
    : recovery === 'ready'
      ? trackMeetChatBilling(
          {
            workspaceId: input.workspaceId,
            actorId: input.userId,
            requestId: input.requestId,
          },
          run.runId,
          metadata
        )
      : undefined;
  const started = Date.now();
  const held = Math.max(1, Math.ceil(reservedCredits));
  let observed: ObservedMeetUsage | undefined;
  let success:
    | {
        answer: Answer;
        usageFallback: boolean;
        priced: Awaited<ReturnType<typeof calculateAiStudioUsageCost>>;
      }
    | undefined;
  let failure: unknown;
  let settlementPending = false;
  const price = (usage: Answer['usage'], searchCount: number) =>
    calculateAiStudioUsageCost({
      workspaceId: input.workspaceId,
      modelId: input.model.id,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      searchCount,
    });
  let settlement: SettleAiStudioRunInput;
  try {
    onReserved?.();
    if (search && !allowSearch) input.onSearchCreditsUnavailable?.();
    const generationStarted = performance.now();
    const answer = await (
      tracking ? generate(allowSearch, tracking) : generate(allowSearch)
    ).finally(() => {
      input.timing?.record('generation', performance.now() - generationStarted);
    });
    observed = answer;
    if (!answer.usage.available)
      throw new MeetCallAccessError(
        503,
        'AI usage accounting is unavailable',
        'MIRA_PRIVATE_BILLING_FAILED'
      );
    const priced = await price(answer.usage, answer.searchCount);
    // Generated text with zero reported usage is an unmeasured provider
    // response. Charge the same hold that expiry uses for an open step.
    const usageFallback = !!(
      input.privateChat &&
      answer.text.trim() &&
      priced.billedCredits <= 0
    );
    success = {
      answer,
      usageFallback,
      priced: usageFallback ? { ...priced, billedCredits: held } : priced,
    };
  } catch (error) {
    failure = error;
    observed ??= observedUsage(error);
  } finally {
    // Match expiry recovery for a failed tracked run. Only a closed,
    // durably checkpointed step is eligible for partial pricing.
    const settlementStarted = performance.now();
    const usage = observed?.usage;
    const attemptFailure =
      failure instanceof MeetAiProviderAttemptError ? failure : undefined;
    const mayHaveIncurredCost =
      observed !== undefined ||
      tracking?.metadata().provider_dispatched === true ||
      attemptFailure?.dispatchedWithoutOutput === false;
    const measured = attemptFailure?.dispatchUncertain
      ? undefined
      : (success?.priced ??
        (usage?.available === true
          ? await Promise.resolve()
              .then(() => price(usage, observed!.searchCount))
              .catch(() => undefined)
          : undefined));
    const actualCredits = measured
      ? Math.min(measured.billedCredits, held)
      : mayHaveIncurredCost
        ? held
        : 0;
    settlement = {
      runId: run.runId,
      status: success ? 'succeeded' : 'failed',
      actualCredits,
      ...(measured && usage?.available
        ? {
            providerCostUsd: measured.providerCostUsd,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
          }
        : {}),
      ...(success
        ? { latencyMs: Date.now() - started }
        : { errorClass: 'provider_failed' }),
      metadata: {
        ...(tracking?.metadata() ?? metadata),
        ...(onReserved
          ? { meet_stream_settlement: { state: 'finalized' } }
          : {}),
        usage_source: success
          ? 'provider'
          : !mayHaveIncurredCost
            ? 'unavailable'
            : measured
              ? 'observed_partial'
              : 'unpriced_partial',
        ...(success ? { search_count: success.answer.searchCount } : {}),
      },
    };
    if (tracking?.dispatchUnconfirmed()) {
      // Leave ambiguous checkpoint writes for the ledger's expiry decision.
      settlementPending = true;
    } else if (input.finalizePrivateChat || input.finalizeChat) {
      const safeFallback =
        input.candidate?.hasNext &&
        failure instanceof MeetAiProviderAttemptError &&
        failure.dispatchedWithoutOutput &&
        failure.failure !== 'fatal' &&
        !observed &&
        actualCredits === 0;
      const attempt = input.candidate
        ? {
            index: input.candidate.index,
            payerWorkspaceId: input.workspaceId,
            ...(safeFallback ? { canFallback: true as const } : {}),
          }
        : undefined;
      const finalize = input.finalizePrivateChat ?? input.finalizeChat;
      const finalized = await finalize?.(
        settlement,
        success?.answer.text,
        attempt
      ).catch(() => 'pending' as const);
      settlementPending = !finalized || finalized === 'pending';
      if (success && finalized === 'failed') {
        success = undefined;
        failure = new MeetCallAccessError(
          503,
          'AI usage settlement did not complete',
          input.privateChat
            ? 'MIRA_PRIVATE_BILLING_FAILED'
            : 'MIRA_ATTENDEE_STOPPED'
        );
      }
    } else {
      await Effect.runPromise(
        Effect.retry(
          Effect.tryPromise(() => settleAiStudioRun(settlement)),
          { times: 2 }
        )
      ).catch(async () => {
        if (input.privateChat)
          await rememberPrivateChatFailedSettlement(
            input.requestId,
            settlement
          ).catch(() => {
            console.warn('Private Mira settlement reminder unavailable');
          });
        settlementPending = true;
      });
    }
    if (legacyPrivateChat && success && !settlementPending) {
      const charge = await confirmPrivateChatCharge({
        runId: run.runId,
        requestId: input.requestId,
        userId: input.userId,
        workspaceId: input.workspaceId,
      }).catch(() => 'pending' as const);
      if (charge !== 'charged') {
        success = undefined;
        if (charge === 'pending') settlementPending = true;
        else
          failure = new MeetCallAccessError(
            503,
            'Private Mira could not confirm a credit charge',
            'MIRA_PRIVATE_BILLING_FAILED'
          );
      }
    }
    input.timing?.record('settlement', performance.now() - settlementStarted);
  }

  if (settlementPending)
    throw new MeetCallAccessError(
      503,
      'AI usage settlement is still pending',
      finalizeChat && !input.privateChat
        ? 'MIRA_ATTENDEE_SETTLEMENT_PENDING'
        : 'MIRA_PRIVATE_SETTLEMENT_PENDING'
    );

  if (!success && failure instanceof MeetAiProviderAttemptError) {
    failure.settlementConfirmed = true;
    if (!observed && settlement.actualCredits === 0)
      failure.zeroSettlementConfirmed = true;
    throw failure;
  }
  if (!success) {
    if (!(failure instanceof MeetCallAccessError) && !input.privateChat)
      throw failure;
    const error =
      failure instanceof MeetCallAccessError
        ? failure
        : new MeetCallAccessError(
            503,
            'AI usage could not be accounted for',
            'MIRA_PRIVATE_BILLING_FAILED'
          );
    error.aiBillingSettled = true;
    throw error;
  }
  await recordAiStudioRunStep({
    runId: run.runId,
    sequence: 0,
    kind: 'model',
    name: 'meeting_chat',
    status: 'succeeded',
    modelId: input.model.id,
    billedCredits: settlement.actualCredits,
    providerCostUsd: settlement.providerCostUsd,
    inputTokens: settlement.inputTokens,
    outputTokens: settlement.outputTokens,
    latencyMs: Date.now() - started,
    metadata: {
      app: MEETING_APP,
      usage_source: success.usageFallback ? 'unpriced_partial' : 'provider',
    },
  }).catch(() => {
    console.warn('Meeting AI run step recording pending', { runId: run.runId });
  });
  return success.answer;
}
