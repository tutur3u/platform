import {
  capMaxOutputTokensByCredits,
  estimateTokenCredits,
  readModelTokenPrices,
} from '@tuturuuu/ai/credits/cap-output-tokens';
import {
  checkAiCredits,
  deductAiCredits,
} from '@tuturuuu/ai/credits/check-credits';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { PLATFORM_LANGUAGE_MODEL_ID } from '@tuturuuu/utils/ai-model-defaults';
import type { LanguageModelUsage } from 'ai';
import {
  COURSE_MAX_OUTPUT_TOKENS,
  COURSE_MIN_OUTPUT_TOKENS,
} from './ai-step-limits';

const FEATURE = 'generate';
const BALANCE_CODES: ReadonlySet<string> = new Set([
  'CREDITS_EXHAUSTED',
  'DAILY_LIMIT_REACHED',
  'NO_BALANCE',
]);

type Payer = { userId: string; wsId: string };

/** Rather too many than too few: two characters each, plus the answer schema. */
const estimateInputTokens = (text: string) =>
  Math.ceil(text.length / 2) + 2_000;

/**
 * The output limit for one course, or null when the credits are too few.
 * A course is longer than one chat answer, so its own limit replaces the
 * plan's limit per request. The balance still caps it, after the input is
 * paid, because a charge above the balance would be refused as a whole.
 */
export async function admitCourseAiStep(
  sbAdmin: TypedSupabaseClient,
  { userId, wsId }: Payer,
  input: string
): Promise<number | null> {
  const credits = await checkAiCredits(
    wsId,
    PLATFORM_LANGUAGE_MODEL_ID,
    FEATURE,
    { userId }
  );
  if (!credits.allowed) {
    if (!credits.errorCode || BALANCE_CODES.has(credits.errorCode)) return null;
    // The balance is not the reason, so nobody should be told that it is.
    throw new Error('Course AI step refused');
  }

  const { inputPricePerToken, outputPricePerToken } =
    await readModelTokenPrices(sbAdmin, PLATFORM_LANGUAGE_MODEL_ID);
  if (inputPricePerToken === null || !outputPricePerToken) {
    throw new Error('Course AI step has no price');
  }
  const inputCredits = estimateTokenCredits({
    inputPricePerToken,
    inputTokens: estimateInputTokens(input),
    outputPricePerToken,
  });

  const maxOutputTokens = await capMaxOutputTokensByCredits(
    sbAdmin,
    PLATFORM_LANGUAGE_MODEL_ID,
    COURSE_MAX_OUTPUT_TOKENS,
    credits.remainingCredits - inputCredits,
    1,
    outputPricePerToken
  );
  return maxOutputTokens !== null && maxOutputTokens >= COURSE_MIN_OUTPUT_TOKENS
    ? maxOutputTokens
    : null;
}

/** Call only after the course is saved, so a failed try costs nothing. */
export async function chargeCourseAiStep(
  { userId, wsId }: Payer,
  usage: LanguageModelUsage
): Promise<number> {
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
