import { createGoogle } from '@ai-sdk/google';
import { describe, expect, it, vi } from 'vitest';
import { createGoogleChatProviderOptions } from './provider-options';
import {
  type ChatThinkingMode,
  resolveChatReasoningSettings,
} from './reasoning-settings';

const modelFamilies = [
  {
    models: [
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-2.5-flash-image',
      'gemini-3-pro-image',
      'gemini-3.1-flash-live-preview',
      'gemini-3.1-flash-tts-preview',
      'gemini-3.5-transcribe',
      'gemini-3.5-transcribe-live',
      'gemini-3.8-flash-lite-tts',
      'gemini-3.8-flash-tts',
      'gemini-3.8-live',
      'gemini-3.8-live-extended-thinking',
      'gemini-decision-1',
      'gemini-embedding-001',
      'gemini-embedding-2',
      'gemini-omni-1.2-flash',
      'gemini-omni-flash-preview',
      'text-embedding-005',
      'text-multilingual-embedding-002',
      'veo-3.1-fast-generate-001',
      'veo-3.1-generate-001',
      'veo-3.1-lite-generate-001',
    ],
    fast: undefined,
    thinking: undefined,
  },
  {
    models: [
      'gemini-2.5-flash',
      'gemini-2.5-flash-batch',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash-lite-batch',
    ],
    fast: { thinkingBudget: 0 },
    thinking: { thinkingBudget: 24576 },
  },
  {
    models: ['gemini-2.5-pro', 'gemini-2.5-pro-batch'],
    fast: { thinkingBudget: 128 },
    thinking: { thinkingBudget: 32768 },
  },
  {
    models: [
      'gemini-3-flash',
      'gemini-3-flash-batch',
      'gemini-3-flash-preview',
      'gemini-3.1-flash-image',
      'gemini-3.1-flash-lite',
      'gemini-3.1-flash-lite-batch',
      'gemini-3.1-flash-lite-image',
      'gemini-3.1-flash-lite-preview',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite-batch',
      'gemini-3.6-flash',
      'gemini-3.6-flash-batch',
      'gemini-nano-banana-2.1',
      'gemma-4-26b-a4b-it',
      'gemma-4-31b-it',
    ],
    fast: { thinkingLevel: 'minimal' },
    thinking: { thinkingLevel: 'high' },
  },
  {
    models: [
      'gemini-3-pro',
      'gemini-3-pro-preview',
      'gemini-3.1-pro-preview',
      'gemini-3.1-pro-preview-batch',
      'gemini-3.7-flash',
      'gemini-3.8-flash',
      'gemini-4-argon',
      'gemini-4-carbon',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-neon-fast',
    ],
    fast: { thinkingLevel: 'low' },
    thinking: { thinkingLevel: 'high' },
  },
];

describe.each<ChatThinkingMode>(['fast', 'thinking'])('%s mode', (mode) => {
  it.each(
    modelFamilies.flatMap((family) =>
      family.models.map((model) => ({ model, expected: family[mode] }))
    )
  )(
    'sends supported Google thinking settings for $model',
    async ({ model, expected }) => {
      const fetch = vi.fn(
        async (_url: RequestInfo | URL, _init?: RequestInit) =>
          Response.json({
            candidates: [
              {
                content: { parts: [{ text: 'answer' }], role: 'model' },
                finishReason: 'STOP',
              },
            ],
          })
      );
      const google = createGoogle({ apiKey: 'test-key', fetch });
      const reasoning = resolveChatReasoningSettings(`google/${model}`, mode);
      const providerOptions = createGoogleChatProviderOptions(reasoning);

      expect(resolveChatReasoningSettings(model, mode)).toEqual(reasoning);
      expect(providerOptions.vertex.thinkingConfig).toEqual(
        providerOptions.google.thinkingConfig
      );

      await google(model).doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
        reasoning: reasoning.effort,
        providerOptions,
      });

      expect(fetch).toHaveBeenCalledOnce();
      const requestBody = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
      expect(requestBody.generationConfig.thinkingConfig).toEqual(
        expected && { ...expected, includeThoughts: mode === 'thinking' }
      );
    }
  );
});
