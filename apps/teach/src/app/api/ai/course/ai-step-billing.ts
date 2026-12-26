import { capMaxOutputTokensByCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import {
  checkAiCredits,
  deductAiCredits,
} from '@tuturuuu/ai/credits/check-credits';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { PLATFORM_LANGUAGE_MODEL_ID } from '@tuturuuu/utils/ai-model-defaults';
import type { LanguageModelUsage } from 'ai';

const FEATURE = 'generate';

/**
 * Whether writing the course costs credits on top of the file conversion.
 * Off until a price is decided; turning it on needs no other change.
 */
export const courseAiStepBilling = { enabled: false };

type Payer = { userId: string; wsId: string };

/** Checks the balance and returns the output limit it allows. */
export async function admitCourseAiStep(
  sbAdmin: TypedSupabaseClient,
  { userId, wsId }: Payer
): Promise<{ allowed: boolean; maxOutputTokens?: number }> {
  if (!courseAiStepBilling.enabled) return { allowed: true };

  const credits = await checkAiCredits(
    wsId,
    PLATFORM_LANGUAGE_MODEL_ID,
    FEATURE,
    { userId }
  );
  if (!credits.allowed) return { allowed: false };

  const maxOutputTokens = await capMaxOutputTokensByCredits(
    sbAdmin,
    PLATFORM_LANGUAGE_MODEL_ID,
    credits.maxOutputTokens,
    credits.remainingCredits
  );
  return maxOutputTokens === null
    ? { allowed: false }
    : { allowed: true, maxOutputTokens };
}

/** Call only after the course is saved, so a failed try costs nothing. */
export async function chargeCourseAiStep(
  { userId, wsId }: Payer,
  usage: LanguageModelUsage
): Promise<number> {
  if (!courseAiStepBilling.enabled) return 0;

  try {
    const deduction = await deductAiCredits({
      feature: FEATURE,
      inputTokens: usage.inputTokens ?? 0,
      metadata: { source: 'course_generation' },
      modelId: PLATFORM_LANGUAGE_MODEL_ID,
      outputTokens: usage.outputTokens ?? 0,
      reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
      userId,
      wsId,
    });
    if (deduction.success) return deduction.creditsDeducted;
  } catch {
    // The course is saved; report it uncharged instead of failing the request.
  }
  console.error('Failed to charge the course AI step');
  return 0;
}
