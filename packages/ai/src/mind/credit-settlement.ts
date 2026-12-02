import { aiErrorName } from '../request-error-metadata';
import type { SupabaseClient } from '@tuturuuu/supabase';
import type { LanguageModelUsage } from 'ai';
import {
  type ChatCreditBudget,
  createChatReservationSettlement,
} from '../chat/google/route-credits';
import { createPersistingSseStreamConsumer } from '../chat/google/stream-lifetime';
import {
  deductAiCredits,
  recordUnbilledAiCharge,
} from '../credits/check-credits';

type RegisterRequestWork = (work: Promise<unknown>) => void;

export type MindUsage = Partial<
  Pick<LanguageModelUsage, 'inputTokens' | 'outputTokens' | 'totalTokens'>
> & {
  outputTokenDetails?: Partial<LanguageModelUsage['outputTokenDetails']>;
};

export type MindStepLike = {
  usage?: MindUsage;
};

export function sumMindStepUsage(steps?: readonly MindStepLike[]): {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
} {
  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  for (const step of steps ?? []) {
    inputTokens += Math.max(0, step.usage?.inputTokens ?? 0);
    outputTokens += Math.max(0, step.usage?.outputTokens ?? 0);
    reasoningTokens += Math.max(
      0,
      step.usage?.outputTokenDetails?.reasoningTokens ?? 0
    );
  }
  return { inputTokens, outputTokens, reasoningTokens };
}

export function createMindCreditSettlement(params: {
  budget: ChatCreditBudget;
  chargeKey?: string;
  modelId: string;
  sbAdmin: SupabaseClient;
  userId: string;
  wsId: string;
}) {
  const settlement = createChatReservationSettlement({
    budget: params.budget,
    chargeKey: params.chargeKey,
    modelId: params.modelId,
    sbAdmin: params.sbAdmin,
    userId: params.userId,
    wsId: params.wsId,
  });

  let finalized = false;

  const release = async () => {
    if (finalized) return;
    finalized = true;
    await settlement.release();
  };

  return {
    release,
    settle: async (usage: {
      inputTokens: number;
      outputTokens: number;
      reasoningTokens: number;
    }) => {
      if (finalized) return;
      finalized = true;
      try {
        if (settlement.settle) {
          await settlement.settle({ ...usage, searchCount: 0 });
          return;
        }
        const hasUsage =
          usage.inputTokens > 0 ||
          usage.outputTokens > 0 ||
          usage.reasoningTokens > 0;
        if (!hasUsage) return;
        const result = await deductAiCredits({
          feature: 'chat',
          inputTokens: usage.inputTokens,
          modelId: params.modelId,
          outputTokens: usage.outputTokens,
          reasoningTokens: usage.reasoningTokens,
          userId: params.userId,
          wsId: params.wsId,
          ...(params.chargeKey
            ? { metadata: { chargeKey: params.chargeKey } }
            : {}),
        });
        if (!result.success) {
          await recordUnbilledAiCharge({
            errorCode: result.errorCode ?? 'DEDUCTION_FAILED',
            feature: 'chat',
            inputTokens: usage.inputTokens,
            modelId: params.modelId,
            outputTokens: usage.outputTokens,
            reasoningTokens: usage.reasoningTokens,
            userId: params.userId,
            wsId: params.wsId,
          });
        }
      } finally {
        await settlement.release().catch(() => undefined);
      }
    },
  };
}

/**
 * Consumes the UI message SSE stream after disconnect and runs `onFinalize` so
 * async pre-stream or mid-stream errors always settle or release any active
 * credit reservation. Lifetime extension reuses the request-scoped
 * `createPersistingSseStreamConsumer` (Next `after()` / Worker `ctx.waitUntil`),
 * so this module adds no detached background owner of its own.
 */
export function createMindSseStreamConsumer(
  onFinalize: () => Promise<void>,
  register?: RegisterRequestWork
) {
  return createPersistingSseStreamConsumer(register, async () => {
    await onFinalize().catch((error) => {
      console.error('Mind AI stream credit finalization failed:', {
        errorName: aiErrorName(error),
      });
    });
  });
}
