import { PLATFORM_LANGUAGE_MODEL_NAME } from '@tuturuuu/utils/ai-model-defaults';

export const MEET_AI_MODEL = PLATFORM_LANGUAGE_MODEL_NAME;
// Standard paid API pricing, verified 2026-11-29. USD per million tokens.
// https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite
export const MEET_AI_PRICING = { text: 0.3, audio: 0.3, output: 2.5 };

export type MeetUsagePricing = typeof MEET_AI_PRICING;

export function measureMeetUsage(
  metadata: unknown,
  kind: 'audio' | 'text' = 'audio',
  model?: { name: string; pricing: MeetUsagePricing }
) {
  const pricing = model
    ? {
        text: model.pricing.text,
        audio: model.pricing.audio,
        output: model.pricing.output,
      }
    : MEET_AI_PRICING;
  const modelName = model?.name ?? MEET_AI_MODEL;
  const value = metadata as {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    promptTokensDetails?: { modality: string; tokenCount: number }[];
  } | null;
  const valid = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (
    !value ||
    !valid(value.promptTokenCount) ||
    !valid(value.candidatesTokenCount)
  ) {
    return {
      costUsd: null,
      usage: { model: modelName, available: false as const },
    };
  }
  const inputTokens = value.promptTokenCount;
  const rawDetails = value.promptTokensDetails;
  const details =
    Array.isArray(rawDetails) &&
    rawDetails.length > 0 &&
    rawDetails.every(
      (entry) =>
        entry &&
        (entry.modality === 'AUDIO' || entry.modality === 'TEXT') &&
        valid(entry.tokenCount)
    ) &&
    rawDetails.reduce((sum, entry) => sum + entry.tokenCount, 0) === inputTokens
      ? rawDetails
      : undefined;
  const audioTokens = details
    ?.filter((entry) => entry.modality === 'AUDIO')
    .reduce((sum, entry) => sum + entry.tokenCount, 0);
  const outputTokens =
    value.candidatesTokenCount +
    (valid(value.thoughtsTokenCount) ? value.thoughtsTokenCount : 0);
  // Missing modality accounting must not silently bill audio at the text rate.
  const costUsd =
    details?.some((entry) => entry.modality === 'AUDIO') || kind === 'text'
      ? (Math.max(0, inputTokens - (audioTokens ?? 0)) * pricing.text +
          (audioTokens ?? 0) * pricing.audio +
          outputTokens * pricing.output) /
        1_000_000
      : null;
  return {
    costUsd,
    usage: {
      model: modelName,
      available: true as const,
      inputTokens,
      audioTokens: audioTokens ?? null,
      outputTokens,
      pricing,
      ...(model ? {} : { pricingDate: '2026-11-29' }),
      currency: 'USD',
    },
  };
}
