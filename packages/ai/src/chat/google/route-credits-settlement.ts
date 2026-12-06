import {
  deductAiCredits,
  recordUnbilledAiCharge,
} from '@tuturuuu/ai/credits/check-credits';
import {
  commitFixedAiCreditReservation,
  releaseFixedAiCreditReservation,
  settleMeteredAiCreditReservation,
} from '@tuturuuu/ai/credits/reservations';
import type { SupabaseClient } from '@tuturuuu/supabase';
import {
  type AiTokenUsage,
  normalizeAiTokenUsage,
} from '../../credits/token-usage';
import { aiErrorName } from '../../request-error-metadata';
import { countGoogleSearchQueries } from './google-search-usage';

const EXPIRED_OR_INACTIVE_RESERVATION_CODES = new Set([
  'RESERVATION_EXPIRED',
  'RESERVATION_NOT_ACTIVE',
  'RESERVATION_NOT_FOUND',
]);
const UNAMBIGUOUS_UNCOMMITTED_RESERVATION_CODES = new Set([
  'RESERVATION_EXPIRED',
  'RESERVATION_NOT_FOUND',
]);
const MAX_SETTLEMENT_IDEMPOTENCY_ENTRIES = 10_000;
const directDeductionPromisesByKey = new Map<string, Promise<void>>();

function runIdempotentDirectDeduction(
  key: string,
  work: () => Promise<void>
): Promise<void> {
  const existing = directDeductionPromisesByKey.get(key);
  if (existing) {
    return existing;
  }

  const pending = work().catch((error) => {
    directDeductionPromisesByKey.delete(key);
    throw error;
  });

  if (directDeductionPromisesByKey.size >= MAX_SETTLEMENT_IDEMPOTENCY_ENTRIES) {
    const oldestKey = directDeductionPromisesByKey.keys().next().value;
    if (oldestKey !== undefined) {
      directDeductionPromisesByKey.delete(oldestKey);
    }
  }
  directDeductionPromisesByKey.set(key, pending);
  return pending;
}

export function createChatStreamCreditFinalizer(
  modelId: string,
  settlement: ReturnType<typeof createChatReservationSettlement>
) {
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    searchCount: 0,
  };

  return {
    recordStep(
      step: Parameters<typeof countGoogleSearchQueries>[1] & {
        usage: AiTokenUsage;
      }
    ) {
      const tokens = normalizeAiTokenUsage(step.usage);
      usage.inputTokens += tokens.inputTokens;
      usage.outputTokens += tokens.outputTokens;
      usage.reasoningTokens += tokens.reasoningTokens;
      usage.searchCount += countGoogleSearchQueries(
        modelId,
        step,
        step.toolCalls ?? []
      );
    },
    async finalize() {
      try {
        if (Object.values(usage).some((value) => value > 0)) {
          await settlement.settle?.({ ...usage });
        } else {
          await settlement.release();
        }
      } catch (error) {
        console.error('Failed to finalize AI chat credit reservation.', {
          errorName: aiErrorName(error),
        });
      }
    },
  };
}

export async function settleOrReleaseChatCreditReservation({
  sbAdmin,
  reservationId,
  idempotencyKey,
  wsId,
  userId,
  modelId,
  chatMessageId,
  inputTokens,
  outputTokens,
  reasoningTokens,
  searchCount,
}: {
  sbAdmin: SupabaseClient;
  reservationId: string;
  idempotencyKey?: string;
  wsId?: string;
  userId: string;
  modelId: string;
  chatMessageId?: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  searchCount: number;
}): Promise<void> {
  const settlementIdempotencyKey =
    idempotencyKey?.trim() || `reservation:${reservationId}`;
  const hasTokenUsage =
    inputTokens > 0 || outputTokens > 0 || reasoningTokens > 0;
  const metadata = {
    source: 'chat_settlement',
    idempotencyKey: settlementIdempotencyKey,
    reservationId,
    wsId,
    userId,
    ...(chatMessageId ? { chatMessageId } : {}),
  };

  if (!hasTokenUsage && searchCount <= 0) {
    await releaseFixedAiCreditReservation(reservationId, metadata, sbAdmin);
    return;
  }

  if (hasTokenUsage) {
    const settled = await settleMeteredAiCreditReservation(
      reservationId,
      {
        inputTokens,
        outputTokens,
        reasoningTokens,
        metadata,
      },
      sbAdmin
    );

    if (!settled.success) {
      if (
        settled.errorCode &&
        EXPIRED_OR_INACTIVE_RESERVATION_CODES.has(settled.errorCode)
      ) {
        await runIdempotentDirectDeduction(
          `${settlementIdempotencyKey}:expired-direct`,
          async () => {
            let direct: Awaited<ReturnType<typeof deductAiCredits>>;
            try {
              direct = await deductAiCredits({
                wsId,
                userId,
                modelId,
                inputTokens,
                outputTokens,
                reasoningTokens,
                feature: 'chat',
                chatMessageId,
                metadata,
                ...(searchCount > 0 ? { searchCount } : {}),
              });
            } catch (deductError) {
              console.error(
                'Expired-hold direct chat credit deduction threw.',
                {
                  reservationId,
                  wsId,
                  userId,
                  chatMessageId,
                  modelId,
                  errorName: aiErrorName(deductError),
                }
              );
              direct = {
                success: false,
                creditsDeducted: 0,
                remainingCredits: 0,
                errorCode: 'DEDUCTION_THROWN',
              };
            }
            if (!direct.success) {
              await recordUnbilledAiCharge({
                wsId,
                userId,
                modelId,
                inputTokens,
                outputTokens,
                reasoningTokens,
                feature: 'chat',
                chatMessageId,
                ...(searchCount > 0 ? { searchCount } : {}),
                errorCode: direct.errorCode ?? 'DEDUCTION_FAILED',
              });
            }
          }
        );
        return;
      }

      // Permanently commit the active reserved hold so a rejected post-stream
      // charge cannot leave a phantom positive balance. Only enqueue a full
      // message-keyed retry when the commit response proves the hold was not
      // committed; ambiguous transport failures (e.g. COMMIT_FAILED) are logged
      // for reconciliation so a landed fixed commit is never double-charged.
      const committed = await commitFixedAiCreditReservation(
        reservationId,
        {
          ...metadata,
          settlementFallback: settled.errorCode ?? 'SETTLEMENT_FAILED',
        },
        sbAdmin
      );
      if (
        !committed.success &&
        committed.errorCode &&
        UNAMBIGUOUS_UNCOMMITTED_RESERVATION_CODES.has(committed.errorCode)
      ) {
        await recordUnbilledAiCharge({
          wsId,
          userId,
          modelId,
          inputTokens,
          outputTokens,
          reasoningTokens,
          feature: 'chat',
          chatMessageId,
          ...(searchCount > 0 ? { searchCount } : {}),
          errorCode: committed.errorCode,
        });
      }
      console.error(
        'Metered chat credit settlement fell back to reservation commit.',
        {
          reservationId,
          wsId,
          userId,
          chatMessageId,
          modelId,
          settlementError: settled.errorCode,
          committedHold: committed.success,
          commitError: committed.errorCode,
        }
      );
      return;
    }
  } else {
    await releaseFixedAiCreditReservation(reservationId, metadata, sbAdmin);
  }

  if (searchCount > 0 && (wsId || userId)) {
    await runIdempotentDirectDeduction(
      `${settlementIdempotencyKey}:search`,
      async () => {
        let searchDeduction: Awaited<ReturnType<typeof deductAiCredits>>;
        try {
          searchDeduction = await deductAiCredits({
            wsId,
            userId,
            modelId,
            inputTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            searchCount,
            feature: 'chat',
            chatMessageId,
            metadata,
          });
        } catch (searchError) {
          console.error('Post-settlement chat search deduction threw.', {
            reservationId,
            wsId,
            userId,
            chatMessageId,
            modelId,
            searchCount,
            errorName: aiErrorName(searchError),
          });
          searchDeduction = {
            success: false,
            creditsDeducted: 0,
            remainingCredits: 0,
            errorCode: 'DEDUCTION_THROWN',
          };
        }
        if (!searchDeduction.success) {
          await recordUnbilledAiCharge({
            wsId,
            userId,
            modelId,
            inputTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            searchCount,
            feature: 'chat',
            chatMessageId,
            errorCode: searchDeduction.errorCode ?? 'DEDUCTION_FAILED',
          });
        }
      }
    );
  }
}

export function createChatReservationSettlement({
  budget,
  sbAdmin,
  wsId,
  userId,
  modelId,
  chargeKey,
}: {
  budget: { reservationId?: string; reservedCredits?: number };
  sbAdmin: SupabaseClient;
  wsId?: string;
  userId: string;
  modelId: string;
  chargeKey?: string;
}) {
  const reservationId = budget.reservationId;
  const stableChargeKey = chargeKey ?? crypto.randomUUID();
  let finalized = false;

  const release = async () => {
    if (!reservationId || finalized) return;
    finalized = true;
    await releaseFixedAiCreditReservation(
      reservationId,
      { source: 'chat_preflight_release', wsId, userId },
      sbAdmin
    );
  };

  if (!reservationId) {
    if (!budget.reservedCredits || budget.reservedCredits <= 0) {
      return { release, settle: undefined };
    }

    // Paid PAYG fallback runs without a fixed hold, so settle reported usage
    // on every persistence exit (including empty parts and insert failures).
    const settlePayg = async (charge: {
      chatMessageId?: string;
      inputTokens: number;
      outputTokens: number;
      reasoningTokens: number;
      searchCount: number;
    }) => {
      if (finalized) return;
      finalized = true;
      const hasUsage =
        charge.inputTokens > 0 ||
        charge.outputTokens > 0 ||
        charge.reasoningTokens > 0 ||
        charge.searchCount > 0;
      if (!hasUsage) return;

      let direct: Awaited<ReturnType<typeof deductAiCredits>>;
      try {
        direct = await deductAiCredits({
          wsId,
          userId,
          modelId,
          inputTokens: charge.inputTokens,
          outputTokens: charge.outputTokens,
          reasoningTokens: charge.reasoningTokens,
          feature: 'chat',
          chatMessageId: charge.chatMessageId,
          metadata: {
            source: 'chat_payg_settlement',
            chargeKey: stableChargeKey,
            ...(charge.chatMessageId
              ? { chatMessageId: charge.chatMessageId }
              : {}),
          },
          ...(charge.searchCount > 0
            ? { searchCount: charge.searchCount }
            : {}),
        });
      } catch (deductError) {
        console.error('Paid PAYG chat credit deduction threw.', {
          chargeKey: stableChargeKey,
          wsId,
          userId,
          chatMessageId: charge.chatMessageId,
          modelId,
          errorName: aiErrorName(deductError),
        });
        direct = {
          success: false,
          creditsDeducted: 0,
          remainingCredits: 0,
          errorCode: 'DEDUCTION_THROWN',
        };
      }
      if (!direct.success) {
        const queued = await recordUnbilledAiCharge({
          wsId,
          userId,
          modelId,
          inputTokens: charge.inputTokens,
          outputTokens: charge.outputTokens,
          reasoningTokens: charge.reasoningTokens,
          feature: 'chat',
          chatMessageId: charge.chatMessageId,
          ...(charge.searchCount > 0
            ? { searchCount: charge.searchCount }
            : {}),
          errorCode: direct.errorCode ?? 'DEDUCTION_FAILED',
        });
        if (!queued) {
          console.error('Paid PAYG chat credit settlement failed.', {
            chargeKey: stableChargeKey,
            wsId,
            userId,
            chatMessageId: charge.chatMessageId,
            modelId,
            errorCode: direct.errorCode,
          });
        }
      }
    };

    return { release, settle: settlePayg };
  }

  const settle = async (charge: {
    chatMessageId?: string;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    searchCount: number;
  }) => {
    if (finalized) return;
    finalized = true;
    await settleOrReleaseChatCreditReservation({
      sbAdmin,
      reservationId,
      idempotencyKey: `reservation:${reservationId}:${stableChargeKey}`,
      wsId,
      userId,
      modelId,
      ...charge,
    });
  };

  return { release, settle };
}
