import {
  type AiFeature,
  type CreditErrorCode,
  normalizeCreditTier,
} from '@tuturuuu/ai/credits/constants';
import { resolveGatewayModelId } from '@tuturuuu/ai/credits/model-mapping';
import type {
  CreditCheckResult,
  CreditDeductionResult,
  DeductCreditsParams,
} from '@tuturuuu/ai/credits/types';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  decrementAiCreditChargeInFlight,
  incrementAiCreditChargeInFlight,
  invalidateAiCreditSnapshot,
} from '@tuturuuu/utils/ai-temp-auth';
import { databaseErrorCode } from '../request-error-metadata';
import { toLegacyTokenPricing } from './token-usage';

type DeductAiCreditsRpcRow = {
  success?: boolean;
  credits_deducted?: number | string;
  remaining_credits?: number | string;
  error_code?: string | null;
};

type RpcError = { code?: string; message?: string } | null;

/**
 * Pre-flight check: can this workspace use AI credits for the given model/feature?
 * Returns allowance info including remaining credits and effective maxOutputTokens.
 */
export async function checkAiCredits(
  wsId: string | undefined,
  modelId: string,
  feature: AiFeature,
  opts?: { userId?: string; estimatedInputTokens?: number }
): Promise<CreditCheckResult> {
  if (!wsId) {
    return {
      allowed: false,
      remainingCredits: 0,
      tier: 'FREE',
      maxOutputTokens: null,
      errorCode: 'CREDIT_CHECK_FAILED',
      errorMessage: 'Workspace ID is missing.',
    };
  }

  const gatewayModelId = resolveGatewayModelId(modelId);
  // Status snapshots are UI hints only. The RPC is the authoritative gate for
  // daily credit, daily request, and feature-specific request limits.

  const sbAdmin = await createAdminClient({ noCookie: true });
  const { data, error } = await sbAdmin.rpc('check_ai_credit_allowance', {
    p_ws_id: wsId,
    p_model_id: gatewayModelId,
    p_feature: feature,
    ...(opts?.estimatedInputTokens != null
      ? { p_estimated_input_tokens: opts.estimatedInputTokens }
      : {}),
    ...(opts?.userId ? { p_user_id: opts.userId } : {}),
  });

  if (error) {
    console.error('Error checking AI credits:', {
      code: databaseErrorCode(error.code),
    });
    return {
      allowed: false,
      remainingCredits: 0,
      tier: 'FREE',
      maxOutputTokens: null,
      errorCode: 'CREDIT_CHECK_FAILED',
      errorMessage: 'AI credit check failed. Please try again.',
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const rawBalance: unknown = row?.remaining_credits;
  const balance =
    typeof rawBalance === 'number' ||
    (typeof rawBalance === 'string' && rawBalance.trim() !== '')
      ? Number(rawBalance)
      : NaN;
  if (
    !row ||
    typeof row.allowed !== 'boolean' ||
    !Number.isFinite(balance) ||
    balance < 0
  ) {
    return {
      allowed: false,
      remainingCredits: 0,
      tier: 'FREE',
      maxOutputTokens: null,
      errorCode: 'CREDIT_CHECK_FAILED',
      errorMessage: 'AI credit check returned no result. Please try again.',
    };
  }

  return {
    allowed: row.allowed === true && balance > 0,
    remainingCredits: balance,
    tier: normalizeCreditTier(row.tier),
    maxOutputTokens: row.max_output_tokens ?? null,
    errorCode: (row.error_code as CreditErrorCode) ?? null,
    errorMessage: row.error_message ?? null,
  };
}

/**
 * Deduct credits after a successful AI execution.
 * Should be called in the `onFinish` callback or after `generateObject` completes.
 */
export async function deductAiCredits(
  params: DeductCreditsParams
): Promise<CreditDeductionResult> {
  if (!params.wsId) {
    return {
      success: false,
      creditsDeducted: 0,
      remainingCredits: 0,
      errorCode: 'DEDUCTION_FAILED',
    };
  }

  const wsId = params.wsId;
  // Settlement runs after the response stream, outside the request scope, so
  // the admin client must not touch request cookies.
  const sbAdmin = await createAdminClient({ noCookie: true });
  const gatewayModelId = resolveGatewayModelId(params.modelId);
  let inFlightMarked = false;

  if (params.userId) {
    inFlightMarked = await incrementAiCreditChargeInFlight({
      wsId,
      userId: params.userId,
    });
  }

  let data: DeductAiCreditsRpcRow[] | DeductAiCreditsRpcRow | null = null;
  let error: RpcError = null;

  try {
    const pricingUsage = toLegacyTokenPricing(params);
    const response = await sbAdmin.rpc('deduct_ai_credits', {
      p_ws_id: wsId,
      p_model_id: gatewayModelId,
      p_input_tokens: pricingUsage.inputTokens,
      p_output_tokens: pricingUsage.outputTokens,
      p_reasoning_tokens: pricingUsage.reasoningTokens,
      p_feature: params.feature,
      ...(params.executionId ? { p_execution_id: params.executionId } : {}),
      ...(params.chatMessageId
        ? { p_chat_message_id: params.chatMessageId }
        : {}),
      ...(params.metadata
        ? {
            p_metadata:
              params.metadata as unknown as import('@tuturuuu/types').Json,
          }
        : {}),
      ...(params.userId ? { p_user_id: params.userId } : {}),
      ...(params.imageCount ? { p_image_count: params.imageCount } : {}),
      ...(params.searchCount ? { p_search_count: params.searchCount } : {}),
    });
    data = response.data as
      | DeductAiCreditsRpcRow[]
      | DeductAiCreditsRpcRow
      | null;
    error = response.error as RpcError;
  } finally {
    if (inFlightMarked && params.userId) {
      await decrementAiCreditChargeInFlight({
        wsId,
        userId: params.userId,
      });
    }
  }

  if (error) {
    console.error('Error deducting AI credits:', {
      code: databaseErrorCode(error.code),
    });
    return {
      success: false,
      creditsDeducted: 0,
      remainingCredits: 0,
      errorCode: 'DEDUCTION_FAILED',
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return {
      success: false,
      creditsDeducted: 0,
      remainingCredits: 0,
      errorCode: 'NO_RESULT',
    };
  }

  const result = {
    success: row.success ?? false,
    creditsDeducted: Number(row.credits_deducted ?? 0),
    remainingCredits: Number(row.remaining_credits ?? 0),
    errorCode: row.error_code ?? null,
  };

  if (result.success && params.wsId && params.userId) {
    await invalidateAiCreditSnapshot({
      wsId,
      userId: params.userId,
    });
  }

  return result;
}

/**
 * Records a chat charge whose deduction failed after the reply was served, so
 * Cron Control can settle it later. Settlement is idempotent per chat message,
 * so recording a charge that did land never bills it twice. Never throws.
 */
export async function recordUnbilledAiCharge(
  params: DeductCreditsParams & { errorCode?: string | null }
): Promise<boolean> {
  // A charge is attributed to its user: settling one without a user would
  // bill the workspace wallet instead. The caller logs a false result.
  if (!params.wsId || !params.chatMessageId || !params.userId) return false;
  try {
    const sbAdmin = await createAdminClient({ noCookie: true });
    const pricingUsage = toLegacyTokenPricing(params);
    const { data, error } = await sbAdmin.rpc('record_unbilled_ai_charge', {
      p_chat_message_id: params.chatMessageId,
      p_ws_id: params.wsId,
      p_user_id: params.userId,
      p_model_id: resolveGatewayModelId(params.modelId),
      p_feature: params.feature,
      p_input_tokens: pricingUsage.inputTokens,
      p_output_tokens: pricingUsage.outputTokens,
      p_reasoning_tokens: pricingUsage.reasoningTokens,
      p_search_count: params.searchCount ?? 0,
      ...(params.errorCode ? { p_error_code: params.errorCode } : {}),
    });
    return !error && data === true;
  } catch {
    return false;
  }
}
