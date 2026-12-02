import { legacyGoogleModel } from '../routing/legacy-provider';
import { legacyAiProviderRefusal } from '../routing/legacy-provider-policy';
import { capMaxOutputTokensByCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import {
  checkAiCredits,
  deductAiCredits,
} from '@tuturuuu/ai/credits/check-credits';
import { toBareModelName } from '@tuturuuu/ai/credits/model-mapping';
import {
  normalizeAiTokenUsage,
  toLegacyTokenPricing,
} from '../credits/token-usage';
import {
  PlanModelResolutionError,
  resolvePlanModel,
} from '@tuturuuu/ai/credits/resolve-plan-model';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { type FinishReason, streamText } from 'ai';
import { type NextRequest, NextResponse } from 'next/server';
import { validateApiKeyHash } from '../api-key-hash';
import { withAiMemory } from '../memory';
import { aiRequestErrorMetadata } from '../request-error-metadata';

function databaseErrorCode(code: unknown) {
  return typeof code === 'string' &&
    /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)
    ? code
    : null;
}

const ALLOWED_MODELS = [
  {
    name: 'gemini-2.0-flash',
    price: {
      per1MInputTokens: 0.1,
      per1MOutputTokens: 0.4,
      per1MReasoningTokens: 0.4,
    },
  },
  {
    name: 'gemini-2.0-flash-lite',
    price: {
      per1MInputTokens: 0.075,
      per1MOutputTokens: 0.3,
      per1MReasoningTokens: 0.3,
    },
  },
  {
    name: 'gemini-2.5-flash',
    price: {
      per1MInputTokens: 0.3,
      per1MOutputTokens: 2.5,
      per1MReasoningTokens: 2.5,
    },
  },
  {
    name: 'gemini-2.5-flash-lite',
    price: {
      per1MInputTokens: 0.1,
      per1MOutputTokens: 0.4,
      per1MReasoningTokens: 0.4,
    },
  },
  {
    name: 'gemini-2.5-pro',
    price: {
      per1MInputTokens: 1.25,
      per1MOutputTokens: 10,
      per1MReasoningTokens: 10,
    },
  },
] as const satisfies {
  name: string;
  price: {
    per1MInputTokens: number;
    per1MOutputTokens: number;
    per1MReasoningTokens: number;
  };
}[];

export function createPOST(
  _options: { serverAPIKeyFallback?: boolean } = {
    serverAPIKeyFallback: false,
  }
) {
  // Higher-order function that returns the actual request handler
  return async function handler(req: NextRequest): Promise<Response> {
    const providerRefusal = legacyAiProviderRefusal();
    if (providerRefusal) return providerRefusal;
    const requestId = crypto.randomUUID();
    const sbAdmin = await createAdminClient();

    const {
      prompt,
      accessKey,
      configs = {
        wsId: ROOT_WORKSPACE_ID,
        model: 'gemini-2.0-flash-lite',
        systemPrompt: '',
        thinkingBudget: 0,
        includeThoughts: false,
      },
    } = (await req.json()) as {
      prompt?: string;
      dataType?: 'text' | 'file' | 'image';
      mimeType?: string;
      accessKey?: {
        id: string;
        value: string;
      };
      configs?: {
        wsId: string;
        model: (typeof ALLOWED_MODELS)[number]['name'];
        systemPrompt?: string;
        thinkingBudget?: number;
        includeThoughts?: boolean;
      };
    };

    if (!configs?.wsId) {
      configs.wsId = ROOT_WORKSPACE_ID;
    }

    if (!configs?.systemPrompt) {
      configs.systemPrompt = '';
    }

    if (!configs?.thinkingBudget) {
      configs.thinkingBudget = 0;
    }

    if (!configs?.includeThoughts) {
      configs.includeThoughts = false;
    }

    try {
      if (!accessKey?.id || !accessKey?.value) {
        console.error('Missing accessId or accessKey');
        return new Response('Missing accessId or accessKey', { status: 400 });
      }

      if (!prompt) {
        console.error('Missing prompt');
        return new Response('Missing prompt', { status: 400 });
      }

      const { data: apiKeyData, error: apiKeyError } = await sbAdmin
        .from('workspace_api_keys')
        .select('id, created_by, scopes, key_hash')
        .eq('ws_id', configs.wsId)
        .eq('id', accessKey.id)
        .single();

      const isValidAccessKey =
        !apiKeyError &&
        !!apiKeyData?.key_hash &&
        (await validateApiKeyHash(accessKey.value, apiKeyData.key_hash));

      if (!isValidAccessKey || !apiKeyData) {
        // A Postgres error can echo the request's ids, so only its code is logged.
        console.error('Invalid accessId or accessKey', {
          code: databaseErrorCode(apiKeyError?.code),
          requestId,
        });
        return new Response('Invalid accessId or accessKey', { status: 400 });
      }

      let effectiveModel = configs.model;
      try {
        const resolvedModel = await resolvePlanModel({
          capability: 'language',
          requestedModel: configs.model,
          wsId: configs.wsId,
        });
        effectiveModel = toBareModelName(
          resolvedModel.modelId
        ) as (typeof ALLOWED_MODELS)[number]['name'];
        configs.model = effectiveModel;
      } catch (error) {
        if (error instanceof PlanModelResolutionError) {
          const status = error.code === 'NO_ALLOCATION' ? 503 : 500;
          return NextResponse.json(
            { error: error.message, code: error.code },
            { status }
          );
        }

        throw error;
      }

      // Pre-flight AI credit check (no userId available for API key auth)
      const creditCheck = await checkAiCredits(
        configs.wsId,
        effectiveModel,
        'generate'
      );
      if (!creditCheck.allowed) {
        return NextResponse.json(
          {
            error: creditCheck.errorMessage || 'AI credits insufficient',
            code: creditCheck.errorCode,
          },
          { status: 403 }
        );
      }

      if (!effectiveModel) {
        console.error('Missing model');
        return new Response('Missing model', { status: 400 });
      }

      if (!ALLOWED_MODELS.some((model) => model.name === effectiveModel)) {
        console.error('Invalid model');
        return new Response(
          `Invalid model: ${effectiveModel}\nAllowed models: ${ALLOWED_MODELS.map((model) => model.name).join(', ')}`,
          { status: 400 }
        );
      }

      if (!configs.wsId) {
        console.error('Missing workspace ID');
        return new Response('Missing workspace ID', { status: 400 });
      }

      if (!apiKeyData.scopes.includes(effectiveModel)) {
        console.error('Invalid model');
        return new Response(
          `Invalid model: ${effectiveModel}\nAllowed models: ${apiKeyData.scopes.join(', ')}`,
          { status: 400 }
        );
      }

      const apiKeyId = apiKeyData.id;

      let result: {
        input: string;
        output: string;
        usage: {
          inputTokens: number;
          outputTokens: number;
          reasoningTokens: number;
          totalTokens: number;
        };
        finishReason: FinishReason;
      } | null = null;

      // Apply credit-budget cap on maxOutputTokens (defense-in-depth)
      const cappedMaxOutput = await capMaxOutputTokensByCredits(
        sbAdmin,
        effectiveModel,
        creditCheck.maxOutputTokens,
        creditCheck.remainingCredits
      );
      if (cappedMaxOutput === null) {
        return NextResponse.json(
          {
            error: 'AI request budget could not be verified',
            code: 'CREDIT_CHECK_FAILED',
          },
          { status: 503 }
        );
      }

      const stream = streamText({
        model: await withAiMemory({
          customId: `generate-${apiKeyId}-${Date.now()}`,
          model: legacyGoogleModel(effectiveModel),
          product: 'ai_chat',
          source: 'api_generate',
          surface: 'api_generate',
          userId: apiKeyData.created_by,
          wsId: configs.wsId,
        }),
        prompt,
        system: configs.systemPrompt,
        ...(cappedMaxOutput ? { maxOutputTokens: cappedMaxOutput } : {}),
        onError: ({ error }) => {
          console.error(
            'AI generation stream failed',
            aiRequestErrorMetadata(error, requestId)
          );
        },
        onFinish: async ({ text, finishReason, usage }) => {
          const normalizedUsage = normalizeAiTokenUsage(usage);
          const pricingUsage = toLegacyTokenPricing(normalizedUsage);
          result = {
            input: prompt,
            output: text,
            usage: {
              ...normalizedUsage,
              totalTokens: usage.totalTokens ?? 0,
            },
            finishReason,
          };

          const insertData = {
            ws_id: configs.wsId,
            api_key_id: apiKeyId,
            model_id: effectiveModel,
            input: prompt,
            output: text,
            finish_reason: String(finishReason),
            input_tokens: pricingUsage.inputTokens,
            output_tokens: pricingUsage.outputTokens,
            reasoning_tokens: pricingUsage.reasoningTokens,
            total_tokens: usage.totalTokens ?? 0,
            system_prompt: configs.systemPrompt ?? '',
          };

          const { data: execData, error: saveError } = await sbAdmin
            .from('workspace_ai_executions')
            .insert(insertData)
            .select('id')
            .single();

          if (saveError) {
            console.error('Error saving AI execution', {
              code: databaseErrorCode(saveError.code),
              requestId,
            });
          }

          // Deduct AI credits (no userId for API key auth)
          deductAiCredits({
            wsId: configs.wsId,
            modelId: effectiveModel,
            ...normalizedUsage,
            feature: 'generate',
            executionId: execData?.id,
          }).catch((error: unknown) =>
            console.error(
              'Failed to deduct AI credits:',
              aiRequestErrorMetadata(error, requestId)
            )
          );
        },
        providerOptions: {
          google: {
            responseModalities: ['TEXT'],
            thinkingConfig: {
              thinkingBudget: configs.thinkingBudget ?? 0,
              includeThoughts: configs.includeThoughts ?? false,
            },
          },
        },
      });

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for await (const _ of stream.textStream) {
        // console.log(textPart);
      }

      // Calculate the cost of the request
      const model = ALLOWED_MODELS.find(
        (model) => model.name === effectiveModel
      );
      if (!model) {
        console.error('Invalid model');
        return new Response('Invalid model', { status: 400 });
      }

      if (!result) {
        console.error('No result');
        return new Response('No result', { status: 400 });
      }

      const typedResult = result as {
        input: string;
        output: string;
        usage: {
          inputTokens: number;
          outputTokens: number;
          reasoningTokens: number;
          totalTokens: number;
        };
        finishReason: FinishReason;
      };

      const pricingUsage = toLegacyTokenPricing(typedResult.usage);
      const cost = {
        inputCost:
          (typedResult.usage.inputTokens / 1_000_000) *
          model.price.per1MInputTokens,
        outputCost:
          (pricingUsage.outputTokens / 1_000_000) *
          model.price.per1MOutputTokens,
        reasoningCost:
          (typedResult.usage.reasoningTokens / 1_000_000) *
          model.price.per1MReasoningTokens,
      };

      const totalCostUSD =
        cost.inputCost + cost.outputCost + cost.reasoningCost;

      // Fetch dynamic USD→VND exchange rate via DB function, fallback to 26000
      let exchangeRate = 26000;
      try {
        const { data: rate } = await sbAdmin.rpc('get_exchange_rate', {
          p_from_currency: 'USD',
          p_to_currency: 'VND',
        });
        if (rate && Number(rate) > 0) {
          exchangeRate = Number(rate);
        }
      } catch {
        // Use fallback rate
      }
      const totalCostVND = totalCostUSD * exchangeRate;

      // Format VND cost: show up to 3 decimal places if under 1 VND, otherwise whole number
      const formattedVNDCost =
        totalCostVND < 1
          ? `${totalCostVND.toFixed(3)} VND`
          : `${totalCostVND.toFixed(0)} VND`;

      return NextResponse.json({
        ...typedResult,
        cost: {
          inputCost: `$${cost.inputCost.toFixed(8)}`,
          outputCost: `$${cost.outputCost.toFixed(8)}`,
          reasoningCost: `$${cost.reasoningCost.toFixed(8)}`,
          totalCost: `$${totalCostUSD.toFixed(8)}`,
          totalCostVND: formattedVNDCost,
        },
      });
    } catch (error) {
      console.error(
        'AI request failed',
        aiRequestErrorMetadata(error, requestId)
      );
      return NextResponse.json(
        {
          error: 'Could not complete the request. Please try again.',
          message: 'Could not complete the request. Please try again.',
        },
        { status: 500 }
      );
    }
  };
}
