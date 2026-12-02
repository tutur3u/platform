import { legacyGoogleModel } from '@tuturuuu/ai/routing/legacy-provider';
import { webLegacyAiProviderRefusal } from '@/lib/web-identity-abuse-guard';
import 'server-only';

import {
  createChatReservationSettlement,
  performCreditPreflight,
} from '@tuturuuu/ai/chat/google/route-credits';
import { resolvePlanModel } from '@tuturuuu/ai/credits/resolve-plan-model';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  generateText,
  type LanguageModelUsage,
  NoObjectGeneratedError,
} from 'ai';
import {
  createOfficeAssistService,
  OFFICE_ASSIST_LIMITS,
  OfficeAssistError,
} from '@/lib/office/assist';
import type { OfficeAssistGenerate } from '@/lib/office/assist/service';
import { officeJson } from '@/lib/office/response';
import type { OfficeSuggestionRequest } from './request';

const unavailable = () => officeJson({ code: 'AI_UNAVAILABLE' }, 503);

export async function generateOfficeSuggestion({
  request,
  wsId,
  actorId,
  signal,
}: {
  request: OfficeSuggestionRequest;
  wsId: string;
  actorId: string;
  signal: AbortSignal;
}) {
  const providerRefusal = webLegacyAiProviderRefusal();
  if (providerRefusal) return providerRefusal;
  const { modelId } = await resolvePlanModel({ wsId, capability: 'language' });
  const googleModel = /^google\/(gemini-[a-z0-9.-]+)$/.exec(modelId)?.[1];
  if (!googleModel) return unavailable();

  const model = legacyGoogleModel(googleModel);
  const sbAdmin = await createAdminClient({ noCookie: true });
  const limit =
    request.kind === 'slides_deck'
      ? OFFICE_ASSIST_LIMITS.slides.defaultMaxOutputTokens
      : OFFICE_ASSIST_LIMITS.sheets.defaultMaxOutputTokens;
  const generationSignal = AbortSignal.any([
    signal,
    AbortSignal.timeout(90_000),
  ]);

  let failure: Response | undefined;
  const meteredGenerate: OfficeAssistGenerate = async (options) => {
    // UTF-8 bytes are a conservative prompt estimate. Include room for the
    // structured-output schema and provider framing.
    const estimatedInputTokens =
      new TextEncoder().encode(JSON.stringify([options.system, options.prompt]))
        .byteLength + 4096;
    const budget = await performCreditPreflight({
      wsId,
      model: modelId,
      userId: actorId,
      sbAdmin,
      estimatedInputTokens,
      reserveCredits: true,
    });
    if ('error' in budget) {
      failure = officeJson(await budget.error.json(), budget.error.status);
      throw new Error('Office assist credit admission denied');
    }

    const settlement = createChatReservationSettlement({
      budget,
      sbAdmin,
      wsId,
      userId: actorId,
      modelId,
    });
    const settle = settlement.settle;
    if (!budget.reservationId || !settle || !budget.cappedMaxOutput) {
      await settlement.release();
      failure = unavailable();
      throw new Error('Office assist requires a credit reservation');
    }
    if (generationSignal.aborted) {
      await settlement.release();
      generationSignal.throwIfAborted();
    }

    const charge = async (usage: LanguageModelUsage | undefined) => {
      if (
        usage?.inputTokens === undefined ||
        usage.outputTokens === undefined ||
        usage.inputTokens + usage.outputTokens <= 0
      ) {
        // Keep the hold until expiry when provider usage cannot be reconciled.
        failure = unavailable();
        throw new Error('Office assist provider usage unavailable');
      }
      await settle({
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
        searchCount: 0,
      });
    };

    const result = await generateText({
      ...options,
      maxOutputTokens: Math.min(limit, budget.cappedMaxOutput),
    }).catch(async (error: unknown) => {
      if (NoObjectGeneratedError.isInstance(error)) {
        await charge(error.usage);
      } else {
        await settlement.release();
      }
      throw error;
    });
    await charge(result.totalUsage);
    return result;
  };

  const service = createOfficeAssistService({
    model,
    generateText: meteredGenerate,
  });
  try {
    const options = { signal: generationSignal };
    const result =
      request.kind === 'slides_deck'
        ? await service.suggestSlidesDeck(request.input, options)
        : await service.suggestSheetsFormula(request.input, options);
    return officeJson(result);
  } catch (error) {
    if (failure) return failure;
    if (error instanceof OfficeAssistError) {
      return officeJson({ code: error.code }, error.status);
    }
    throw error;
  }
}
