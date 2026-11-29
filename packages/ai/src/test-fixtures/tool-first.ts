import { readFileSync } from 'node:fs';
import { WORKSPACE_TIER_ORDER } from '@tuturuuu/utils/feature-tier-policy';
import { MockLanguageModelV4 } from 'ai/test';
import { GEMINI_31_FLASH_LITE_GATEWAY_MODEL } from '../credits/model-mapping';

const catalog = readFileSync(
  new URL(
    '../../../../apps/database/supabase/migrations/20261129140000_ai_default_gemini_35_flash_lite.sql',
    import.meta.url
  ),
  'utf8'
);

const defaultModel = catalog.match(
  /update public\.ai_credit_plan_allocations\s+set default_language_model = '([^']+)'/u
)?.[1];
const priceRow = catalog.match(
  /\n\s*(0\.\d+), (0\.\d+), (0\.\d+), [^\n]+, true\n\)/u
);
if (!defaultModel || !priceRow) {
  throw new Error(
    'Cannot read the checked-in default language model and rates'
  );
}

export const defaultsByTier = WORKSPACE_TIER_ORDER.map((tier) => ({
  tier,
  modelId: defaultModel,
}));
export const catalogPrices = {
  input_price_per_token: Number(priceRow[1]),
  output_price_per_token: Number(priceRow[2]),
  cache_read_price_per_token: Number(priceRow[3]),
  input_tiers: null,
  output_tiers: null,
};

export const miraCompatibilityDefaultsByTier = defaultsByTier.map(
  ({ tier }) => ({
    tier,
    modelId: GEMINI_31_FLASH_LITE_GATEWAY_MODEL,
  })
);

const compatibilityCatalog = readFileSync(
  new URL(
    '../../../../apps/database/supabase/migrations/20261129134500_ai_model_catalog_admin.sql',
    import.meta.url
  ),
  'utf8'
);
const catalogLines = compatibilityCatalog.split('\n');
const compatibilityRateRow = catalogLines.findIndex((line) =>
  line.trimStart().startsWith(`'${GEMINI_31_FLASH_LITE_GATEWAY_MODEL}',`)
);
const compatibilityRates = catalogLines[compatibilityRateRow + 1]?.match(
  /(0\.\d+), (0\.\d+), true/u
);
if (compatibilityRateRow < 0 || !compatibilityRates) {
  throw new Error('Cannot read the Mira compatibility model rates');
}

const compatibilityPrices = {
  ...catalogPrices,
  input_price_per_token: Number(compatibilityRates[1]),
  output_price_per_token: Number(compatibilityRates[2]),
  cache_read_price_per_token: null,
};

export function getCatalogPrices(modelId: string) {
  if (modelId === defaultModel) return catalogPrices;
  if (modelId !== GEMINI_31_FLASH_LITE_GATEWAY_MODEL) {
    throw new Error(`No fixture rates for model: ${modelId}`);
  }
  return compatibilityPrices;
}

export function toolFirstModel({
  modelId,
  toolName,
  text,
  inputTokens = 1,
}: {
  modelId: string;
  toolName: string;
  text: string;
  inputTokens?: number;
}) {
  const usage = {
    inputTokens: {
      total: inputTokens,
      noCache: inputTokens,
      cacheRead: 0,
      cacheWrite: 0,
    },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
  const call = {
    type: 'tool-call' as const,
    toolCallId: 'first-step',
    toolName,
    input: '{}',
  };
  const finishReason = (first: boolean) => ({
    unified: first ? ('tool-calls' as const) : ('stop' as const),
    raw: undefined,
  });

  const model: MockLanguageModelV4 = new MockLanguageModelV4({
    modelId,
    doStream: async () => {
      const first = model.doStreamCalls.length === 1;
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            if (first) {
              controller.enqueue(call);
            } else if (text) {
              controller.enqueue({ type: 'text-start', id: 'reply' });
              controller.enqueue({
                type: 'text-delta',
                id: 'reply',
                delta: text,
              });
              controller.enqueue({ type: 'text-end', id: 'reply' });
            }
            controller.enqueue({
              type: 'finish',
              finishReason: finishReason(first),
              usage,
            });
            controller.close();
          },
        }),
      };
    },
  });

  return model;
}
