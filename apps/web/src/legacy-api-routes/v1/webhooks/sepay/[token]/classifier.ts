import { legacyGoogleModel } from '@tuturuuu/ai/routing/legacy-provider';
import { webLegacyAiProviderRefusal } from '@/lib/web-identity-abuse-guard';
import { withAiMemory } from '@tuturuuu/ai/memory';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { generateObject } from 'ai';
import { z } from 'zod';
import { runSepayAiEnrichment } from './ai-billing';
import type { NormalizedSepayPayload } from './schemas';

type SepayAdminClient = TypedSupabaseClient;

const CATEGORY_CONFIDENCE_THRESHOLD = 0.6;
const CLASSIFIER_MODEL = 'gemini-3.1-flash-lite';
const CLASSIFIER_TIMEOUT_MS = 4_000;
const fallbackCategoryCache = new Map<string, Promise<string>>();

async function resolveWorkspaceMemoryUserId(input: {
  sbAdmin: SepayAdminClient;
  wsId: string;
}) {
  const { data } = await input.sbAdmin
    .from('workspaces')
    .select('creator_id')
    .eq('id', input.wsId)
    .maybeSingle();

  return data?.creator_id ?? null;
}

const classifierResultSchema = z.object({
  categoryId: z.guid(),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().max(300),
});

async function ensureFallbackCategory(input: {
  isExpense: boolean;
  sbAdmin: SepayAdminClient;
  wsId: string;
}) {
  const fallbackName = input.isExpense
    ? 'Uncategorized Expense'
    : 'Uncategorized Income';
  const cacheKey = `${input.wsId}:${input.isExpense ? 'expense' : 'income'}`;

  const cached = fallbackCategoryCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const fallbackCategoryPromise = (async () => {
    const { data: existing, error: existingError } = await input.sbAdmin
      .from('transaction_categories')
      .select('id')
      .eq('ws_id', input.wsId)
      .eq('name', fallbackName)
      .eq('is_expense', input.isExpense)
      .order('created_at', { ascending: true })
      .limit(1);

    if (existingError) {
      throw new Error('Failed to lookup fallback transaction category');
    }

    const existingCategoryId = existing?.[0]?.id;
    if (existingCategoryId) {
      return existingCategoryId;
    }

    const ensuredCategoryResponse = await input.sbAdmin.rpc(
      'ensure_sepay_fallback_transaction_category' as never,
      {
        p_is_expense: input.isExpense,
        p_name: fallbackName,
        p_ws_id: input.wsId,
      } as never
    );
    const ensuredCategoryId = ensuredCategoryResponse.data as string | null;
    const createError = ensuredCategoryResponse.error;

    if (createError) {
      throw new Error('Failed to create fallback transaction category');
    }

    if (
      typeof ensuredCategoryId !== 'string' ||
      ensuredCategoryId.length === 0
    ) {
      throw new Error('Failed to create fallback transaction category');
    }

    return ensuredCategoryId;
  })();

  fallbackCategoryCache.set(cacheKey, fallbackCategoryPromise);

  try {
    return await fallbackCategoryPromise;
  } finally {
    fallbackCategoryCache.delete(cacheKey);
  }
}

export async function classifyCategoryId(input: {
  isExpense: boolean;
  payload: NormalizedSepayPayload;
  sbAdmin: SepayAdminClient;
  wsId: string;
}) {
  const { data: categories, error } = await input.sbAdmin
    .from('transaction_categories')
    .select('id, name, is_expense, icon, color')
    .eq('ws_id', input.wsId)
    .eq('is_expense', input.isExpense);

  if (error) {
    throw new Error('Failed to load candidate transaction categories');
  }

  const candidateCategories = (categories ?? []) as Array<{
    color: string | null;
    icon: string | null;
    id: string;
    is_expense: boolean | null;
    name: string;
  }>;

  const fallbackCategoryId = await ensureFallbackCategory({
    isExpense: input.isExpense,
    sbAdmin: input.sbAdmin,
    wsId: input.wsId,
  });

  if (webLegacyAiProviderRefusal())
    return {
      categoryId: fallbackCategoryId,
      confidence: 0,
      reason: 'AI classification unavailable',
    };
  if (candidateCategories.length === 0) {
    return {
      categoryId: fallbackCategoryId,
      confidence: 0,
      reason: 'No matching direction categories found, used fallback category.',
    };
  }

  const memoryUserId = await resolveWorkspaceMemoryUserId({
    sbAdmin: input.sbAdmin,
    wsId: input.wsId,
  });

  const classification = await runSepayAiEnrichment({
    execute: async (abortSignal) =>
      generateObject({
        abortSignal,
        model: await withAiMemory({
          addMemory: 'never',
          customId: `sepay-classifier-${input.payload.referenceCode ?? input.payload.code ?? Date.now()}`,
          model: legacyGoogleModel(CLASSIFIER_MODEL),
          product: 'finance',
          source: 'sepay_webhook_classifier',
          surface: 'sepay_webhook_classifier',
          userId: memoryUserId,
          wsId: input.wsId,
        }),
        output: 'object',
        schema: classifierResultSchema,
        prompt: [
          'Select the best matching transaction category from the candidate list.',
          'Choose only one category ID from the list and provide confidence from 0 to 1.',
          'Favor semantic meaning in content, description, code, and reference code.',
          '',
          `Direction: ${input.payload.transferType === 'in' ? 'income' : 'expense'}`,
          `Amount: ${input.payload.transferAmount}`,
          `Gateway: ${input.payload.gateway ?? ''}`,
          `Content: ${input.payload.content ?? ''}`,
          `Description: ${input.payload.description ?? ''}`,
          `Code: ${input.payload.code ?? ''}`,
          `Reference Code: ${input.payload.referenceCode ?? ''}`,
          '',
          `Candidates: ${JSON.stringify(
            candidateCategories.map((category) => ({
              color: category.color,
              icon: category.icon,
              id: category.id,
              name: category.name,
            }))
          )}`,
        ].join('\n'),
      }),
    kind: 'classifier',
    modelId: CLASSIFIER_MODEL,
    payload: input.payload,
    sbAdmin: input.sbAdmin,
    timeoutMs: CLASSIFIER_TIMEOUT_MS,
    wsId: input.wsId,
  });

  if (!classification) {
    return {
      categoryId: fallbackCategoryId,
      confidence: 0,
      reason: 'Classifier failed, used fallback category.',
    };
  }

  try {
    const pickedCategoryId = classification.object.categoryId;
    const pickedConfidence = classification.object.confidence;
    const pickedReason = classification.object.reason;

    const existsInCandidates = candidateCategories.some(
      (category) => category.id === pickedCategoryId
    );

    if (!existsInCandidates) {
      return {
        categoryId: fallbackCategoryId,
        confidence: pickedConfidence,
        reason:
          'Classifier returned a category outside the candidate list, used fallback category.',
      };
    }

    if (pickedConfidence < CATEGORY_CONFIDENCE_THRESHOLD) {
      return {
        categoryId: fallbackCategoryId,
        confidence: pickedConfidence,
        reason:
          pickedReason ||
          'Classifier confidence below threshold, used fallback category.',
      };
    }

    return {
      categoryId: pickedCategoryId,
      confidence: pickedConfidence,
      reason: pickedReason,
    };
  } catch {
    return {
      categoryId: fallbackCategoryId,
      confidence: 0,
      reason: 'Classifier failed, used fallback category.',
    };
  }
}
