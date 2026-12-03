import { toBareModelName } from '../../credits/model-mapping';

export type ChatThinkingMode = 'fast' | 'thinking';

type ReasoningEffort = 'none' | 'minimal' | 'low' | 'high';
type FastReasoning =
  | Exclude<ReasoningEffort, 'high'>
  | { thinkingBudget: number }
  | { thinkingLevel: 'minimal' };

type GoogleChatReasoningSettings = {
  effort?: ReasoningEffort;
  thinkingConfig?: {
    includeThoughts: boolean;
    thinkingBudget?: number;
    thinkingLevel?: 'minimal' | 'high';
  };
};

const gemini25ProMinimum = { thinkingBudget: 128 };
const gemma4Minimum = { thinkingLevel: 'minimal' } as const;

// A null entry omits text-chat thinking controls for models that lack them
// or configure thinking through a separate API such as Gemini Live.
const fastReasoningByModel: ReadonlyMap<string, FastReasoning | null> = new Map<
  string,
  FastReasoning | null
>([
  ['gemini-2.0-flash', null],
  ['gemini-2.0-flash-lite', null],
  ['gemini-2.5-flash', 'none'],
  ['gemini-2.5-flash-batch', 'none'],
  ['gemini-2.5-flash-image', null],
  ['gemini-2.5-flash-lite', 'none'],
  ['gemini-2.5-flash-lite-batch', 'none'],
  ['gemini-2.5-pro', gemini25ProMinimum],
  ['gemini-2.5-pro-batch', gemini25ProMinimum],
  ['gemini-3-flash', 'minimal'],
  ['gemini-3-flash-batch', 'minimal'],
  ['gemini-3-flash-preview', 'minimal'],
  ['gemini-3-pro', 'low'],
  ['gemini-3-pro-image', null],
  ['gemini-3-pro-preview', 'low'],
  ['gemini-3.1-flash-image', 'minimal'],
  ['gemini-3.1-flash-lite', 'minimal'],
  ['gemini-3.1-flash-lite-batch', 'minimal'],
  ['gemini-3.1-flash-lite-image', 'minimal'],
  ['gemini-3.1-flash-lite-preview', 'minimal'],
  ['gemini-3.1-flash-live-preview', null],
  ['gemini-3.1-flash-tts-preview', null],
  ['gemini-3.1-pro-preview', 'low'],
  ['gemini-3.1-pro-preview-batch', 'low'],
  ['gemini-3.5-flash', 'minimal'],
  ['gemini-3.5-flash-lite', 'minimal'],
  ['gemini-3.5-flash-lite-batch', 'minimal'],
  ['gemini-3.5-transcribe', null],
  ['gemini-3.5-transcribe-live', null],
  ['gemini-3.6-flash', 'minimal'],
  ['gemini-3.6-flash-batch', 'minimal'],
  ['gemini-3.7-flash', 'low'],
  ['gemini-3.8-flash', 'low'],
  ['gemini-3.8-flash-lite-tts', null],
  ['gemini-3.8-flash-tts', null],
  ['gemini-3.8-live', null],
  ['gemini-3.8-live-extended-thinking', null],
  ['gemini-4-argon', 'low'],
  ['gemini-4-carbon', 'low'],
  ['gemini-4-hydrogen', 'low'],
  ['gemini-4-neon', 'low'],
  ['gemini-4-neon-fast', 'low'],
  ['gemini-decision-1', null],
  ['gemini-embedding-001', null],
  ['gemini-embedding-2', null],
  ['gemini-nano-banana-2.1', 'minimal'],
  ['gemini-omni-1.2-flash', null],
  ['gemini-omni-flash-preview', null],
  ['gemma-4-26b-a4b-it', gemma4Minimum],
  ['gemma-4-31b-it', gemma4Minimum],
  ['text-embedding-005', null],
  ['text-multilingual-embedding-002', null],
  ['veo-3.1-fast-generate-001', null],
  ['veo-3.1-generate-001', null],
  ['veo-3.1-lite-generate-001', null],
]);

export function resolveChatReasoningSettings(
  modelId: string,
  mode: ChatThinkingMode
): GoogleChatReasoningSettings {
  const fastReasoning = fastReasoningByModel.get(toBareModelName(modelId));
  if (fastReasoning === null) return {};

  const includeThoughts = mode === 'thinking';
  if (
    fastReasoning &&
    typeof fastReasoning === 'object' &&
    'thinkingLevel' in fastReasoning
  ) {
    return {
      thinkingConfig: {
        thinkingLevel: includeThoughts ? 'high' : fastReasoning.thinkingLevel,
        includeThoughts,
      },
    };
  }

  if (includeThoughts)
    return { effort: 'high', thinkingConfig: { includeThoughts } };
  if (typeof fastReasoning === 'object') {
    return { thinkingConfig: { ...fastReasoning, includeThoughts } };
  }
  return {
    effort: fastReasoning ?? 'none',
    thinkingConfig: { includeThoughts },
  };
}

/**
 * The lowest thinking setting a catalogued model accepts, as a Gemini
 * `thinkingConfig`, for answers that must arrive quickly. Unlisted models and
 * models without text thinking controls return undefined and keep the
 * provider default, so an unknown model never receives a setting it rejects.
 */
export function fastGoogleThinkingConfig(
  modelId: string
):
  | { thinkingBudget: number }
  | { thinkingLevel: 'minimal' | 'low' }
  | undefined {
  const fastReasoning = fastReasoningByModel.get(toBareModelName(modelId));
  if (!fastReasoning) return undefined;
  if (typeof fastReasoning === 'object') return fastReasoning;
  if (fastReasoning === 'none') return { thinkingBudget: 0 };
  return { thinkingLevel: fastReasoning };
}
